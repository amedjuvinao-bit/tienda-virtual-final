'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('node:crypto');
const { issueAutomationRequest, verifyAutomationRequest } = require('../../../shared/saas/automationRequest.cjs');
const { issueServiceRequest, verifyServiceRequest } = require('../../../shared/saas/serviceRequest.cjs');
const { createAutomationContext, requireAutomationContext } = require('../../../shared/saas/automationContext.cjs');
const { requireTenantContext } = require('../../../shared/saas/tenantContext.cjs');
const { createSaasApp } = require('../src/app');
const secret = 'automation-test-secret-'.repeat(3), path = '/v1/automation/tenants';
test('la identidad de automatización no puede registrar negocios ni suplantar usuarios', () => {
  const token = issueAutomationRequest({ jwt, secret, path });
  assert.deepEqual(verifyAutomationRequest({ jwt, secret, token, method: 'GET', path }), { principal: 'commerce-automation' });
  for (const options of [{ path: '/v1/tenants' }, { method: 'POST' }, { path: `${path}?after=${randomUUID()}` }, { body: '{}' }]) {
    assert.throws(() => verifyAutomationRequest({ jwt, secret, token, method: 'GET', path, ...options }));
  }
  assert.throws(() => verifyServiceRequest({ jwt, secret, token, method: 'GET', path }));
  assert.throws(() => issueAutomationRequest({ jwt, secret, path: '/v1/tenants' }));
  const userToken = issueServiceRequest({ jwt, secret, userId: 'a'.repeat(24), method: 'GET', path: '/v1/tenants' });
  assert.throws(() => verifyAutomationRequest({ jwt, secret, token: userToken, method: 'GET', path }));
  assert.throws(() => verifyAutomationRequest({ jwt, secret, token, method: 'GET', path, now: () => Date.now() + 31_000 }));
});
test('los permisos internos vencen y no equivalen a una pertenencia administrativa', () => {
  const now = Date.now(), tenantId = randomUUID();
  const ctx = createAutomationContext({ tenantId, expiresAt: now + 30_000 }, now);
  assert.equal(requireAutomationContext(ctx, now).tenantId, tenantId);
  assert.throws(() => requireTenantContext(ctx));
  assert.throws(() => requireAutomationContext({ ...ctx }, now));
  assert.throws(() => requireAutomationContext(ctx, now + 30_000));
  for (const expiresAt of [null, now, now + 34_000]) assert.throws(() => createAutomationContext({ tenantId, expiresAt }, now));
});
test('las rutas internas exigen su audiencia y no muestran identidad ni datos comerciales', async t => {
  const tenantId = randomUUID();
  const app = createSaasApp({ secret, registry: {
    listAutomationTenants: async () => ({ tenantIds: [tenantId], nextCursor: null }),
    assertAutomationTenant: async id => assert.equal(id, tenantId),
  } });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = (route, token) => fetch(root + route, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  assert.equal((await call(path)).status, 401);
  const userToken = issueServiceRequest({ jwt, secret, userId: 'a'.repeat(24), method: 'GET', path: '/v1/tenants' });
  assert.equal((await call(path, userToken)).status, 401);
  const token = issueAutomationRequest({ jwt, secret, path });
  const page = await call(path, token);
  assert.equal(page.status, 200); assert.deepEqual(await page.json(), { tenantIds: [tenantId], nextCursor: null });
  assert.equal((await call('/v1/tenants', token)).status, 401);
  const permitPath = `${path}/${tenantId}/permit`;
  const permit = await call(permitPath, issueAutomationRequest({ jwt, secret, path: permitPath }));
  assert.equal(permit.status, 200); assert.equal(createAutomationContext(await permit.json()).tenantId, tenantId);
});
