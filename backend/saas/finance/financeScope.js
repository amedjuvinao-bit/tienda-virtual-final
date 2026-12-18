'use strict';
const { installTenantScope, finalizeTenantIndexes } = require('../catalog/tenantPersistence');
const enabled = String(process.env.SAAS_FINANCE_ENABLED || 'false').trim() === 'true';
const FINANCE_PERMISSIONS = Object.freeze(['settings:payments', 'payments:view', 'billing:view', 'billing:download']);
function financeTenancyEnabled() { return enabled; }
function installFinanceScope(schema, modelName) { if (enabled) installTenantScope(schema, { modelName, lookups: ['orders'] }); }
function finalizeFinanceIndexes(schema) { if (enabled) finalizeTenantIndexes(schema); }
module.exports = { financeTenancyEnabled, installFinanceScope, finalizeFinanceIndexes, FINANCE_PERMISSIONS };
