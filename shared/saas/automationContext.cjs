'use strict';

const { TENANT_ID, TenantAccessError } = require('./tenantContext.cjs');
const contexts = new WeakSet();
// Internal worker authority is deliberately separate from a user's membership.
// It cannot pass requireTenantContext or acquire administrative permissions.
function createAutomationContext({ tenantId, expiresAt } = {}, now = Date.now()) {
  const deadline = new Date(expiresAt).getTime();
  if (!TENANT_ID.test(tenantId || '') || !Number.isFinite(deadline) || deadline <= now || deadline > now + 33_000) {
    throw new TenantAccessError('AUTOMATION_PERMIT_REQUIRED', 'No se pudo autorizar la tarea.', 503);
  }
  const context = Object.freeze({ tenantId, principal: 'commerce-automation', deadline });
  contexts.add(context);
  return context;
}
function requireAutomationContext(context, now = Date.now()) {
  if (!contexts.has(context) || context.deadline <= now) throw new TenantAccessError('AUTOMATION_PERMIT_REQUIRED', 'La autorización de la tarea venció.', 503);
  return context;
}
module.exports = { createAutomationContext, requireAutomationContext };
