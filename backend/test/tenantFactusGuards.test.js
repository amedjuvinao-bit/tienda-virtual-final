'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { readSaasGatewayConfig } = require('../saas/config');
test('Factus permanece apagado y exige los siete bloques anteriores', () => {
  assert.deepEqual(readSaasGatewayConfig({}), { enabled: false });
  for (const value of ['true', 'TRUE', '1']) assert.throws(() => readSaasGatewayConfig({ SAAS_FACTUS_ENABLED: value }));
  const env = Object.fromEntries(['ENABLED','CATALOG_ENABLED','CUSTOMERS_ENABLED','ORDERS_ENABLED','FINANCE_ENABLED','MANUAL_PAYMENTS_ENABLED','AUTOMATION_ENABLED'].map(key => ['SAAS_' + key, 'true']));
  Object.assign(env, { SAAS_SERVICE_URL: 'https://registry.example.test', SAAS_SERVICE_SECRET: 's'.repeat(48) });
  assert.equal(readSaasGatewayConfig(env).factusEnabled, false);
  assert.equal(readSaasGatewayConfig({ ...env, SAAS_FACTUS_ENABLED: 'true' }).factusEnabled, true);
});
test('el cliente limita respuestas, aísla credenciales y no usa URLs globales ni redirecciones', async () => {
  process.env.BILLING_ENCRYPTION_KEY = randomBytes(48).toString('hex');
  process.env.FACTUS_API_URL = 'https://api.factus.com.co';
  const { createTenantContext } = require('../../shared/saas/tenantContext.cjs');
  const { runWithTenant } = require('../saas/catalog/tenantPersistence');
  const { encrypt } = require('../saas/factus/credentials');
  const { createTransport, readJson } = require('../saas/factus/transport');
  const context = createTenantContext({ tenantId: randomUUID(), membershipId: randomUUID(), userId: 'a'.repeat(24), role: 'owner' });
  await runWithTenant(context, async () => {
    const profile = { _id: 'b'.repeat(24), tenantId: context.tenantId, environment: 'sandbox' };
    profile.credentials = Object.fromEntries(['clientId','clientSecret','username','password'].map(field => [field, encrypt('private-' + field, profile._id, field)]));
    const calls = [];
    const client = createTransport(profile, { fetchImpl: async (url, opts) => { calls.push({url,opts}); return Response.json(url.endsWith('/oauth/token') ? { access_token: 'test-token' } : { ok: true }); } });
    assert.deepEqual(await client.request('GET', '/v2/companies'), { ok: true });
    assert(calls.every(c => c.url.startsWith('https://api-sandbox.factus.com.co/') && c.opts.redirect === 'error'));
    assert.equal(new URLSearchParams(calls[0].opts.body).get('password'), 'private-password');
    const broken = createTransport(profile, { fetchImpl: async () => { throw new Error('private-SECRET'); } });
    await assert.rejects(broken.request('GET', '/v2/companies'), error => error.code === 'FACTUS_CONNECTION_FAILED' && !error.message.includes('SECRET'));
    await assert.rejects(readJson(Response.json({ data: 'x'.repeat(100) }), 20), { code: 'FACTUS_RESPONSE_TOO_LARGE' });
    assert.throws(() => createTransport({ ...profile, tenantId: randomUUID() }), { code: 'FACTUS_PROFILE_INVALID' });
  });
});
test('rangos externos, eliminados, futuros, inactivos, agotados o desconocidos no permiten emisión', () => {
  const { eligibleRange } = require('../saas/factus/profiles');
  const row = { id: 1, document: '21', prefix: 'TEST', from: 1, to: 100, current: 1, is_active: true, start_date: '2000-01-01', end_date: '2099-12-31' };
  assert.equal(eligibleRange(row, '21').eligible, true);
  for (const patch of [{ is_external: true }, { deleted_at: '2026-01-01' }, { start_date: '2099-01-01' }, { is_active: false }, { current: 101 }, { document: 'unknown' }, { document: '22' }]) assert.equal(eligibleRange({ ...row, ...patch }, '21').eligible, false, JSON.stringify(patch));
});
test('los rangos vencen según la fecha de Colombia y no antes por UTC', () => {
  const { eligibleRange } = require('../saas/factus/profiles');
  const row = { id: 1, document: '21', prefix: 'TEST', from: 1, to: 100, current: 1, is_active: true, end_date: '2026-12-18' };
  assert.equal(eligibleRange(row, '21', new Date('2026-12-19T02:00:00Z')).eligible, true);
  assert.equal(eligibleRange(row, '21', new Date('2026-12-19T05:00:00Z')).eligible, false);
});
test('Producción usa exclusivamente el host oficial y no reutiliza el token de Sandbox', async () => {
  const { createTenantContext } = require('../../shared/saas/tenantContext.cjs');
  const { runWithTenant } = require('../saas/catalog/tenantPersistence');
  const { encrypt } = require('../saas/factus/credentials');
  const { createTransport } = require('../saas/factus/transport');
  const context = createTenantContext({ tenantId: randomUUID(), membershipId: randomUUID(), userId: 'a'.repeat(24), role: 'owner' });
  await runWithTenant(context, async () => {
    const calls = [];
    for (const environment of ['sandbox', 'production']) {
      const profile = { _id: randomBytes(12).toString('hex'), tenantId: context.tenantId, environment };
      profile.credentials = Object.fromEntries(['clientId','clientSecret','username','password'].map(field => [field, encrypt(environment + field, profile._id, field)]));
      const client = createTransport(profile, { fetchImpl: async (url, options) => { calls.push({ url, options }); return Response.json(url.endsWith('/oauth/token') ? { access_token: environment + '-token' } : {}); } });
      await client.request('GET', '/v2/companies');
    }
    assert.equal(calls.length, 4);
    assert.equal(calls[0].url, 'https://api-sandbox.factus.com.co/oauth/token');
    assert.equal(calls[2].url, 'https://api.factus.com.co/oauth/token');
    assert.equal(calls[3].options.headers.authorization, 'Bearer production-token');
    assert(calls.every(c => c.options.redirect === 'error'));
    assert.throws(() => createTransport({ tenantId: context.tenantId, environment: 'https://evil.example' }), { code: 'FACTUS_ENVIRONMENT_INVALID' });
  });
});
test('los pagos anteriores a activar Producción y las tareas sin entorno conservan Sandbox', () => {
  const { assertProductionPayment, taskEnvironmentFilter } = require('../saas/factus/environment');
  const profile = { environment: 'production', productionActivatedAt: new Date('2026-12-18T15:00:00Z') };
  assert.throws(() => assertProductionPayment(profile, { createdAt: new Date('2026-12-18T14:59:00Z') }), { code: 'FACTUS_PRODUCTION_NEW_PAYMENT_REQUIRED' });
  assert.throws(() => assertProductionPayment({ environment: 'production' }, {}), { code: 'FACTUS_PRODUCTION_NEW_PAYMENT_REQUIRED' });
  assert.doesNotThrow(() => assertProductionPayment(profile, { createdAt: new Date('2026-12-18T15:01:00Z') }));
  assert.deepEqual(taskEnvironmentFilter('production'), { fiscalEnvironment: 'production' });
  assert(taskEnvironmentFilter('sandbox').$or.some(clause => clause.fiscalEnvironment?.$exists === false));
});
