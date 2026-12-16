'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { createSaasApp } = require('../src/app');
const { readConfig } = require('../src/config');
const { issueServiceRequest } = require('../../../shared/saas/serviceRequest.cjs');
const secret = randomBytes(48).toString('hex');

test('solo acepta llamadas firmadas y no expone excepciones internas', async t => {
  const app = createSaasApp({ secret, registry: { listTenants: async () => { throw new Error('private-password-mongodb://internal'); } } });
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
  const anonymous = await fetch(`${url}/v1/tenants`);
  assert.equal(anonymous.status, 401);
  const token = issueServiceRequest({ jwt, secret, userId: 'a'.repeat(24), method: 'GET', path: '/v1/tenants' });
  const response = await fetch(`${url}/v1/tenants`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert(!JSON.stringify(await response.json()).includes('private-password'));
});

test('rechaza JSON inválido, contenido excesivo y llamadas firmadas para otro contenido', async t => {
  const app = createSaasApp({ secret, registry: { registerTenant: () => assert.fail('No debe registrar') } });
  const server = await new Promise(resolve => { const listener = app.listen(0, '127.0.0.1', () => resolve(listener)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/v1/tenants`;
  const token = issueServiceRequest({ jwt, secret, userId: 'a'.repeat(24), method: 'POST', path: '/v1/tenants', body: '{}' });
  for (const [body, status] of [['{', 400], [JSON.stringify({ value: 'x'.repeat(17_000) }), 413], ['{"different":true}', 401]]) {
    const response = await fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
    assert.equal(response.status, status);
  }
});

test('el servicio exige una base explícita y una clave propia', () => {
  assert.throws(() => readConfig({ SAAS_MONGO_URI: 'mongodb://127.0.0.1', SAAS_SERVICE_SECRET: secret }));
  assert.throws(() => readConfig({ SAAS_MONGO_URI: 'mongodb://127.0.0.1/saas', SAAS_SERVICE_SECRET: 'short' }));
  assert.equal(readConfig({ SAAS_MONGO_URI: 'mongodb://127.0.0.1/saas', SAAS_SERVICE_SECRET: secret }).port, 5100);
});
