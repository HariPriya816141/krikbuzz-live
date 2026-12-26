import dns from 'node:dns';
import mongoose from 'mongoose';

const DEFAULT_DNS_SERVERS = ['8.8.8.8'];

function safeCode(value) {
  if (Number.isInteger(value)) return value;
  return typeof value === 'string' && /^[A-Z0-9_.-]{1,64}$/i.test(value) ? value : undefined;
}

function safeMessage(value) {
  if (typeof value !== 'string') return undefined;
  return value
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[redacted MongoDB URI]')
    .replace(/\b[^\s/@:]+:[^\s/@]+@/g, '[redacted]@')
    .replace(/\b(password|passwd|pwd|username|user)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 400);
}

function safeNestedError(error, depth = 0) {
  if (!error || depth > 2) return undefined;
  const details = {
    errorName: safeMessage(error.name) || 'Error',
    ...(safeCode(error.code) !== undefined ? { errorCode: safeCode(error.code) } : {}),
    ...(safeMessage(error.message) ? { message: safeMessage(error.message) } : {})
  };
  const nestedCause = safeNestedError(error.cause, depth + 1);
  if (nestedCause) details.cause = nestedCause;
  return details;
}

export function safeMongoErrorDetails(error) {
  const reason = error?.reason;
  const servers = reason?.servers instanceof Map ? [...reason.servers.entries()].slice(0, 10) : [];
  const details = {
    errorName: safeMessage(error?.name) || 'Error',
    ...(safeCode(error?.code) !== undefined ? { errorCode: safeCode(error.code) } : {}),
    ...(safeMessage(error?.message) ? { message: safeMessage(error.message) } : {}),
    ...(reason?.type ? {
      topology: {
        type: safeMessage(reason.type),
        servers: servers.map(([address, server]) => ({
          address: safeMessage(address),
          type: safeMessage(server?.type),
          ...(server?.error ? {
            errorName: safeMessage(server.error.name) || 'Error',
            ...(safeCode(server.error.code) !== undefined ? { errorCode: safeCode(server.error.code) } : {}),
            ...(safeMessage(server.error.message) ? { message: safeMessage(server.error.message) } : {}),
            ...(safeNestedError(server.error.cause) ? { cause: safeNestedError(server.error.cause) } : {})
          } : {})
        }))
      }
    } : {})
  };
  if (error?.cause && error.cause !== reason) details.cause = safeNestedError(error.cause);
  return details;
}

export function configureMongoDns(value = process.env.MONGODB_DNS_SERVERS) {
  const servers = (value ?? '').split(',').map(server => server.trim()).filter(Boolean);
  const selectedServers = servers.length ? servers : DEFAULT_DNS_SERVERS;
  // Node's SRV lookup can fail with the Windows resolver even when Windows resolves Atlas records.
  dns.setServers(selectedServers);
  return selectedServers;
}

export async function connectDatabase(uri) {
  if (!uri) throw new Error('MONGODB_URI is required');
  configureMongoDns();
  try {
    await mongoose.connect(uri);
  } catch (error) {
    console.error(`[MongoDB] ${JSON.stringify(safeMongoErrorDetails(error))}`);
    throw error;
  }
  return mongoose.connection;
}
