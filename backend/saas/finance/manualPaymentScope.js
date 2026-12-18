'use strict';
const { installTenantScope, finalizeTenantIndexes } = require('../catalog/tenantPersistence');
const enabled = String(process.env.SAAS_MANUAL_PAYMENTS_ENABLED || 'false').trim() === 'true';
const MANUAL_PAYMENT_PERMISSIONS = Object.freeze(['orders:confirm_manual_payment']);
function manualPaymentsTenancyEnabled() { return enabled; }
function installManualPaymentScope(schema) { if (enabled) installTenantScope(schema, { modelName: 'ManualPaymentConfirmation' }); }
function finalizeManualPaymentIndexes(schema) { if (enabled) finalizeTenantIndexes(schema); }
module.exports = { manualPaymentsTenancyEnabled, installManualPaymentScope, finalizeManualPaymentIndexes, MANUAL_PAYMENT_PERMISSIONS };
