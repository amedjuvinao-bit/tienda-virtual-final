'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readSaasGatewayConfig } = require('../saas/config');
test('los pagos manuales requieren activación explícita y todos los bloques previos', () => {
  for (const environment of [{ SAAS_MANUAL_PAYMENTS_ENABLED: 'TRUE' }, { SAAS_MANUAL_PAYMENTS_ENABLED: 'true' },
    { SAAS_MANUAL_PAYMENTS_ENABLED: 'true', SAAS_FINANCE_ENABLED: 'true' }]) assert.throws(() => readSaasGatewayConfig(environment));
  const base = { SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true', SAAS_ORDERS_ENABLED: 'true', SAAS_FINANCE_ENABLED: 'true',
    SAAS_SERVICE_URL: 'https://registry.example.test', SAAS_SERVICE_SECRET: 's'.repeat(48) };
  assert.equal(readSaasGatewayConfig(base).manualPaymentsEnabled, false);
  assert.equal(readSaasGatewayConfig({ ...base, SAAS_MANUAL_PAYMENTS_ENABLED: ' true ' }).manualPaymentsEnabled, true);
});
function child(code, environment) {
  const run = spawnSync(process.execPath, ['-e', code], { cwd: require('node:path').resolve(__dirname, '..'), encoding: 'utf8', env: { ...process.env, ...environment } });
  assert.equal(run.status, 0, run.stderr);
}
test('la instalación individual conserva el ledger y sus índices originales', () => child(`
  const assert=require('node:assert/strict'), Evidence=require('./models/ManualPaymentConfirmation');
  assert(!Evidence.schema.path('tenantId'));
  assert(Evidence.schema.indexes().some(([key,options])=>key.referenceKey===1 && options.unique && !key.tenantId));
`, { SAAS_ENABLED:'false', SAAS_CATALOG_ENABLED:'false', SAAS_MANUAL_PAYMENTS_ENABLED:'false' }));
test('un servicio invocado sin habilitar la capacidad falla antes de abrir una transacción', () => child(`
  const assert=require('node:assert/strict'); const {createTenantContext}=require('../shared/saas/tenantContext.cjs');
  const {runWithTenant}=require('./saas/catalog/tenantPersistence');
  const {createManualPaymentConfirmationService}=require('./services/manualPaymentConfirmationService');
  const context=createTenantContext({tenantId:'11111111-1111-4111-8111-111111111111',membershipId:'33333333-3333-4333-8333-333333333333',userId:'2'.repeat(24),role:'owner'});
  let started=false; const service=createManualPaymentConfirmationService({mongooseAdapter:{startSession(){started=true;throw new Error('MUST_NOT_START');}}});
  runWithTenant(context, async()=>{await assert.rejects(service.confirmManualPayment({orderId:'1'.repeat(24),payment:{method:'transfer',amount:100,currency:'COP',reference:'REF-1',reason:'Comprobante revisado'},actor:{id:context.userId,label:'Propietario',role:'owner'}}),{code:'TENANT_MANUAL_PAYMENT_NOT_READY'});assert.equal(started,false);}).catch(error=>{console.error(error);process.exitCode=1;});
`, { SAAS_ENABLED:'true', SAAS_CATALOG_ENABLED:'true', SAAS_CUSTOMERS_ENABLED:'true', SAAS_ORDERS_ENABLED:'true', SAAS_FINANCE_ENABLED:'true', SAAS_MANUAL_PAYMENTS_ENABLED:'false' }));
test('un miembro no puede atribuirse el rol propietario al invocar la transacción', () => child(`
  const assert=require('node:assert/strict'); const {createTenantContext}=require('../shared/saas/tenantContext.cjs');
  const {runWithTenant}=require('./saas/catalog/tenantPersistence');
  const {assertManualPaymentTenantActor}=require('./saas/finance/manualPaymentPolicy');
  const {tenantPermissions}=require('./saas/catalog/tenantAdminScope');
  const base={tenantId:'11111111-1111-4111-8111-111111111111',membershipId:'33333333-3333-4333-8333-333333333333',userId:'2'.repeat(24)};
  for(const role of ['owner','admin']) assert(tenantPermissions(createTenantContext({...base,role})).includes('orders:confirm_manual_payment'));
  const context=createTenantContext({...base,role:'member'});assert(!tenantPermissions(context).includes('orders:confirm_manual_payment'));
  runWithTenant(context,()=>assert.throws(()=>assertManualPaymentTenantActor({id:context.userId,role:'owner'}),{code:'TENANT_MANUAL_PAYMENT_FORBIDDEN'})).catch(error=>{console.error(error);process.exitCode=1;});
`, { SAAS_ENABLED:'true', SAAS_CATALOG_ENABLED:'true', SAAS_CUSTOMERS_ENABLED:'true', SAAS_ORDERS_ENABLED:'true', SAAS_FINANCE_ENABLED:'true', SAAS_MANUAL_PAYMENTS_ENABLED:'true' }));
