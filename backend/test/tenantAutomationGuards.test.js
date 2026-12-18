'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readSaasGatewayConfig } = require('../saas/config');
const { createAutomationClient } = require('../saas/automation/automationClient');
test('el proceso exige activación explícita y todas las etapas previas', () => {
  for (const value of ['TRUE', 'true', '1']) assert.throws(() => readSaasGatewayConfig({ SAAS_AUTOMATION_ENABLED: value }));
  assert.deepEqual(readSaasGatewayConfig({}), { enabled: false });
  const env = Object.fromEntries(['ENABLED', 'CATALOG_ENABLED', 'CUSTOMERS_ENABLED', 'ORDERS_ENABLED', 'FINANCE_ENABLED', 'MANUAL_PAYMENTS_ENABLED'].map(flag => [`SAAS_${flag}`, 'true']));
  Object.assign(env, { SAAS_SERVICE_URL: 'https://registry.example.test', SAAS_SERVICE_SECRET: 's'.repeat(48) });
  assert.equal(readSaasGatewayConfig(env).automationEnabled, false);
  assert.equal(readSaasGatewayConfig({ ...env, SAAS_AUTOMATION_ENABLED: ' true ' }).automationEnabled, true);
});
test('el cliente no acepta respuestas excesivas, páginas sin orden o permisos ajenos', async () => {
  const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222';
  for (const page of [{ tenantIds: [b, a], nextCursor: null }, { tenantIds: [a, a], nextCursor: null },
    { tenantIds: [a], nextCursor: b }, { tenantIds: Array(51).fill(a), nextCursor: null }, { data: 'x'.repeat(130 * 1024) }]) {
    const client = createAutomationClient({ serviceUrl: 'https://registry.example.test', secret: 'x'.repeat(48), fetchImpl: async () => Response.json(page) });
    await assert.rejects(client.listTenants());
  }
  const client = createAutomationClient({ serviceUrl: 'https://registry.example.test', secret: 'x'.repeat(48), fetchImpl: async () => Response.json({ tenantId: b, expiresAt: new Date(Date.now() + 30_000) }) });
  await assert.rejects(client.permit(a));
});
test('la instalación actual no inicia el nuevo proceso ni accede a MongoDB', async () => {
  const { createTaskRunner } = require('../saas/automation/taskRunner');
  await assert.rejects(createTaskRunner().runOne(), /TENANT_AUTOMATION_DISABLED/);
});
