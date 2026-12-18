'use strict';
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const enabled = String(process.env.SAAS_FACTUS_ENABLED || 'false').trim() === 'true';
function factusEnabled() { return enabled; }
function fail(code, message = 'No se pudo completar la operación fiscal.', status = 409) { throw new TenantAccessError(code, message, status); }
function assertFactusEnabled() {
  if (!enabled) fail('TENANT_FACTUS_DISABLED', 'Factus por negocio no está habilitado.', 503);
  require('../automation/config').assertAutomationEnabled();
}
function objectId(value) { if (!/^[a-f\d]{24}$/.test(String(value || ''))) fail('FACTUS_INVALID_ID', 'Identificador inválido.', 400); return value; }
function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !allowed.includes(k))) fail('FACTUS_INVALID_FIELDS', 'Revisa los campos enviados.', 400);
}
function safeError(error) { return error instanceof TenantAccessError && /^FACTUS_[A-Z_]+$/.test(error.code) ? error.code : 'FACTUS_OPERATION_FAILED'; }
module.exports = { factusEnabled, assertFactusEnabled, fail, fields, objectId, safeError };
