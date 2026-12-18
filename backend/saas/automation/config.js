'use strict';
const enabled = String(process.env.SAAS_AUTOMATION_ENABLED || 'false').trim() === 'true';
const dependenciesReady = ['SAAS_ENABLED', 'SAAS_CATALOG_ENABLED', 'SAAS_CUSTOMERS_ENABLED', 'SAAS_ORDERS_ENABLED',
  'SAAS_FINANCE_ENABLED', 'SAAS_MANUAL_PAYMENTS_ENABLED'].every(flag => String(process.env[flag] || 'false').trim() === 'true');
function automationEnabled() { return enabled; }
function assertAutomationEnabled() {
  if (!enabled) throw new Error('TENANT_AUTOMATION_DISABLED');
  if (!dependenciesReady) throw new Error('TENANT_AUTOMATION_DEPENDENCIES_REQUIRED');
}
module.exports = { automationEnabled, assertAutomationEnabled };
