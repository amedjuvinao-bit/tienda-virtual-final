'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { issueServiceRequest, verifyServiceRequest, ISSUER, AUDIENCE, bodyHash } = require('../../../shared/saas/serviceRequest.cjs');
const secret = randomBytes(48).toString('base64url');
const request = { jwt, secret, userId: 'a'.repeat(24), method: 'POST', path: '/v1/tenants', body: '{"name":"Tienda A","slug":"tienda-a"}' };

test('la identidad de servicio se vincula con usuario, método, ruta y contenido exacto', () => {
  const token = issueServiceRequest(request);
  assert.deepEqual(verifyServiceRequest({ ...request, token }), { userId: request.userId });
  for (const changed of [{ method: 'GET' }, { path: '/v1/tenants?other=1' }, { body: '{"name":"Otra"}' }, { secret: randomBytes(48).toString('hex') }]) {
    assert.throws(() => verifyServiceRequest({ ...request, token, ...changed }));
  }
});

test('rechaza tokens vencidos, futuros, sin firma, de otra audiencia y con una duración mayor', () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: request.userId, jti: 'request', method: request.method, path: request.path,
    bodyHash: bodyHash(request.body), iss: ISSUER, aud: AUDIENCE, iat: now, exp: now + 30 };
  for (const overrides of [{ iat: now - 100, exp: now - 70 }, { iat: now + 100, exp: now + 130 },
    { aud: 'another-service' }, { iss: 'browser' }, { exp: now + 600 }, { sub: 'not-a-user' }]) {
    const token = jwt.sign({ ...payload, ...overrides }, secret, { algorithm: 'HS256' });
    assert.throws(() => verifyServiceRequest({ ...request, token }));
  }
  const unsigned = jwt.sign(payload, '', { algorithm: 'none' });
  assert.throws(() => verifyServiceRequest({ ...request, token: unsigned }));
});

test('nunca incluye permisos globales o credenciales en la afirmación de identidad', () => {
  const claims = jwt.decode(issueServiceRequest({ ...request, role: 'superadmin', permissions: ['*'] }));
  assert.equal(claims.sub, request.userId);
  for (const key of ['role', 'permissions', 'secret', 'password', 'body']) assert.equal(claims[key], undefined);
});
