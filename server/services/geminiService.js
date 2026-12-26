import { GoogleGenAI } from '@google/genai';
import { createRateLimitAwareFetch, GeminiRequestLimiter } from './geminiRequestLimiter.js';

let client;
let clientKey;
let clientTimeout;
export const geminiRequestLimiter = new GeminiRequestLimiter({ maxRequests: 10, maxCommentaryRequests: 2 });
const rateLimitAwareFetch = createRateLimitAwareFetch(geminiRequestLimiter);

// A shared client avoids constructing a new Gemini SDK client for each AI feature call.
export async function generateGeminiText(prompt, { apiKey = process.env.GEMINI_API_KEY, model = process.env.GEMINI_MODEL || 'gemini-2.5-flash', timeoutMs = 5000, config = {}, signal, feature = 'general' } = {}) {
  if (!apiKey) throw new Error('Gemini API key is not configured');
  if (!client || clientKey !== apiKey || clientTimeout !== timeoutMs) {
    client = new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 }, fetch: rateLimitAwareFetch } });
    clientKey = apiKey;
    clientTimeout = timeoutMs;
  }
  return geminiRequestLimiter.run(feature, async () => {
    const response = await client.models.generateContent({
      model,
      contents: prompt,
      config: { ...config, abortSignal: signal }
    });
    return response.text;
  });
}

function safeProviderStatus(value) {
  return typeof value === 'string' && /^[A-Z0-9_]{1,48}$/.test(value) ? value : undefined;
}

function providerErrorPayload(error) {
  if (typeof error?.message !== 'string') return {};
  try {
    const parsed = JSON.parse(error.message);
    return parsed?.error && typeof parsed.error === 'object' ? parsed.error : parsed;
  } catch {
    return { message: error.message };
  }
}

function readProviderDetails(payload) {
  const messages = [];
  const paths = [];
  const details = Array.isArray(payload?.details) ? payload.details : [];
  for (const detail of details) {
    for (const value of [detail?.message, detail?.reason]) {
      if (typeof value === 'string') messages.push(value);
    }
    const violations = Array.isArray(detail?.fieldViolations) ? detail.fieldViolations : [];
    for (const violation of violations) {
      if (typeof violation?.field === 'string') paths.push(violation.field);
      if (typeof violation?.description === 'string') messages.push(violation.description);
    }
    if (detail?.metadata && typeof detail.metadata === 'object') {
      for (const [key, value] of Object.entries(detail.metadata)) {
        if (typeof value === 'string' && /field|path|parameter|location/i.test(key)) paths.push(value);
      }
    }
  }
  // Some Google RPC errors provide structured BadRequest fields outside details.
  const violations = Array.isArray(payload?.fieldViolations) ? payload.fieldViolations : [];
  for (const violation of violations) {
    if (typeof violation?.field === 'string') paths.push(violation.field);
    if (typeof violation?.description === 'string') messages.push(violation.description);
  }
  if (payload?.metadata && typeof payload.metadata === 'object') {
    for (const [key, value] of Object.entries(payload.metadata)) {
      if (typeof value === 'string' && /field|path|parameter|location/i.test(key)) paths.push(value);
    }
  }
  return { messages, paths };
}

function safeProviderPath(paths) {
  const normalized = paths.join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  if (/response.?mime.?type|response.?json.?schema|response.?schema|response format/.test(normalized)) return 'response_format';
  if (/generation.?config|generation config/.test(normalized)) return 'generation_config';
  if (/contents|parts/.test(normalized)) return 'contents';
  if (/model|api.?version/.test(normalized)) return 'model_or_api_version';
  return paths.length ? 'other' : undefined;
}

// Inspect provider text in memory, then return fixed labels only. Never log provider text.
export function classifyGeminiProviderError(error) {
  const payload = providerErrorPayload(error);
  const providerDetails = readProviderDetails(payload);
  const text = `${typeof payload?.message === 'string' ? payload.message : ''} ${providerDetails.messages.join(' ')}`.toLowerCase();
  const providerPath = safeProviderPath(providerDetails.paths);
  const providerStatus = safeProviderStatus(payload?.status);
  const result = (providerReason, explanation) => ({ providerReason, explanation, ...(providerStatus ? { providerStatus } : {}), ...(providerPath ? { providerPath } : {}) });

  if (/unknown|unrecognized|unsupported|unexpected|cannot find/.test(text) && /field|parameter|name/.test(text)) {
    return result('unsupported_field', 'Provider rejected an unsupported request field or parameter.');
  }
  if ((providerPath === 'response_format' && /invalid|unsupported|malformed|violat|schema/.test(text)) || (/schema|response.?mime.?type|response.?json.?schema/.test(text) && /invalid|unsupported|unknown|not supported|malformed|violat/.test(text))) {
    return result('invalid_response_schema', 'Provider rejected the structured response configuration.');
  }
  if (providerPath === 'generation_config' && providerDetails.messages.length) {
    return result('invalid_generation_config', 'Provider identified an invalid generation setting.');
  }
  if (/model|generatecontent|api version/.test(text) && /not supported|unsupported|not found|incompatible/.test(text)) {
    return result('model_api_incompatibility', 'Provider reports that the model and API operation are incompatible.');
  }
  if (/contents?.*(missing|not specified|empty|required)|malformed request|invalid json|request body.*invalid|unable to parse request/.test(text)) {
    return result('malformed_request', 'Provider rejected the request structure or contents.');
  }
  if (providerPath === 'contents') return result('malformed_request', 'Provider identified the contents or parts as invalid.');
  if (providerPath === 'model_or_api_version') return result('model_api_incompatibility', 'Provider identified the model or API version as incompatible.');
  if (providerPath) return result('unsupported_field', 'Provider identified a request field that it rejected.');
  return result('invalid_request', 'Provider rejected request validation; no safe specific reason was available.');
}

// Log only provider metadata and fixed diagnostic labels; errors can contain user text.
export function logGeminiFailure(feature, error, { timedOut = false } = {}) {
  const safeCode = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(value) ? value : undefined;
  const status = [error?.status, error?.statusCode, error?.response?.status]
    .find(value => Number.isInteger(value) && value >= 100 && value <= 599);
  const providerDiagnosis = status === 400 ? classifyGeminiProviderError(error) : {};
  const fields = {
    feature,
    errorClass: safeCode(error?.name) || 'Error',
    ...(status ? { httpStatus: status } : {}),
    ...providerDiagnosis,
    ...(Number.isFinite(error?.retryAfterMs) ? { retryAfterSeconds: Math.ceil(error.retryAfterMs / 1000) } : {}),
    ...(typeof error?.reason === 'string' ? { limiterReason: error.reason } : {}),
    ...(safeCode(error?.code) ? { errorCode: safeCode(error.code) } : {}),
    ...(safeCode(error?.cause?.name) ? { causeClass: safeCode(error.cause.name) } : {}),
    ...(safeCode(error?.cause?.code) ? { causeCode: safeCode(error.cause.code) } : {}),
    timedOut: Boolean(timedOut)
  };
  console.error(`[Gemini] ${JSON.stringify(fields)}`);
}
