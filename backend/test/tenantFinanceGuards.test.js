'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readSaasGatewayConfig } = require('../saas/config');
test('consultas financieras desactivadas y dependencias completas obligatorias', () => {
  assert.equal(readSaasGatewayConfig({}).enabled, false);
  for (const environment of [{ SAAS_FINANCE_ENABLED: 'TRUE' }, { SAAS_FINANCE_ENABLED: 'true' },
    { SAAS_FINANCE_ENABLED: 'true', SAAS_ORDERS_ENABLED: 'true' }]) assert.throws(() => readSaasGatewayConfig(environment));
  const base = { SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true', SAAS_ORDERS_ENABLED: 'true',
    SAAS_SERVICE_URL: 'https://registry.example.test', SAAS_SERVICE_SECRET: 's'.repeat(48) };
  assert.equal(readSaasGatewayConfig(base).financeEnabled, false);
  assert.equal(readSaasGatewayConfig({ ...base, SAAS_FINANCE_ENABLED: ' true ' }).financeEnabled, true);
});
function child(code, enabled) {
  const run = spawnSync(process.execPath, ['-e', code], { cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8',
    env: { ...process.env, SAAS_ENABLED: enabled, SAAS_CATALOG_ENABLED: enabled, SAAS_CUSTOMERS_ENABLED: enabled, SAAS_ORDERS_ENABLED: enabled, SAAS_FINANCE_ENABLED: enabled } });
  assert.equal(run.status, 0, run.stderr);
}
test('la instalación individual conserva índices únicos globales y ningún campo nuevo', () => child(`
  const assert=require('node:assert/strict'), Attempt=require('./models/PaymentAttempt'), Invoice=require('./models/ElectronicInvoice');
  assert(!Attempt.schema.path('tenantId')); assert(!Invoice.schema.path('tenantId'));
  assert(Attempt.schema.indexes().some(([key,options])=>key.reference===1 && options.unique && !key.tenantId));
`, 'false'));
test('propietario y administrador reciben consulta y borrador, sin facultad de cobrar o emitir', () => child(`
  const assert=require('node:assert/strict'); const {createTenantContext}=require('../shared/saas/tenantContext.cjs');
  const {tenantPermissions}=require('./saas/catalog/tenantAdminScope');
  const base={tenantId:'11111111-1111-4111-8111-111111111111',membershipId:'33333333-3333-4333-8333-333333333333',userId:'2'.repeat(24)};
  for(const role of ['owner','admin']) {
    const permissions=tenantPermissions(createTenantContext({...base,role}));
    for(const allowed of ['payments:view','settings:payments','billing:view','billing:download']) assert(permissions.includes(allowed));
    for(const denied of ['billing:create','billing:retry','billing:settings','orders:confirm_manual_payment','orders:refund','orders:fulfillment']) assert(!permissions.includes(denied));
  }
  const member=tenantPermissions(createTenantContext({...base,role:'member'})); assert(!member.includes('billing:view'));assert(!member.includes('payments:view'));
`, 'true'));
test('las respuestas de consulta excluyen documentos, enlaces y payloads fiscales guardados', () => {
  const { invoiceSummary, creditNoteSummary } = require('../saas/finance/billingPresentation');
  const row = { id: 'own', invoiceNumber: 'INV', orderId: 'foreign', providerErrors: { password: 'hidden' }, fiscalInfo: { password: 'hidden' },
    customer: { businessName: 'Cliente', raw: { token: 'hidden' } }, links: { pdf: 'hidden' }, officialDocuments: { pdf: { url: 'hidden' } } };
  for (const dto of [invoiceSummary(row), creditNoteSummary({ ...row, invoice: row })]) {
    assert(!JSON.stringify(dto).includes('hidden')); assert(!JSON.stringify(dto).includes('foreign'));
  }
});
test('las credenciales y cuentas no quedan en los snapshots administrativos', () => {
  const { sanitizeValue } = require('../middleware/adminAccessGate');
  const safe = sanitizeValue({ settings: { credentials: { manual: { accountNumber: 'bank-secret' }, wompi: { webhookSecret: 'webhook-secret' } } } });
  assert(!JSON.stringify(safe).includes('bank-secret')); assert(!JSON.stringify(safe).includes('webhook-secret'));
});
