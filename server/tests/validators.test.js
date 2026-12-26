import test from 'node:test';
import assert from 'node:assert/strict';
import { validEmail, validPassword } from '../utils/validators.js';

test('validEmail accepts a basic address and rejects malformed input', () => {
  assert.equal(validEmail('fan@example.com'), true);
  assert.equal(validEmail('not-an-email'), false);
  assert.equal(validEmail(''), false);
});

test('validPassword enforces the documented length bounds', () => {
  assert.equal(validPassword('Secure123'), true);
  assert.equal(validPassword('short'), false);
  assert.equal(validPassword('x'.repeat(129)), false);
  assert.equal(validPassword(undefined), false);
});
