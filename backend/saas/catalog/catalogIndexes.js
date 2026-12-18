'use strict';
const { TENANT_ID } = require('../../../shared/saas/tenantContext.cjs');
function catalogModels() {
  const customers = require('../customers/customerScope').customersTenancyEnabled();
  const orders = require('../orders/orderScope').ordersTenancyEnabled();
  const finance = require('../finance/financeScope').financeTenancyEnabled();
  const manualPayments = require('../finance/manualPaymentScope').manualPaymentsTenancyEnabled();
  return ['Product', 'ProductTaxonomy', 'InventoryStock', 'InventoryMovement', 'InventoryReservation',
    'Branch', 'SiteSettings', 'Order', 'Counter', 'TenantCatalogAuditLog', 'TenantCatalogState',
    ...(customers ? ['Customer', 'CustomerFollowUp', 'CustomerAuditEvent', 'Subscriber', 'NewsletterConsentEvent', 'Cart', 'TenantCustomerPreferences'] : []),
    ...(orders ? ['OrderEvent', 'OrderNote', 'IdempotencyKey', 'ElectronicInvoice', 'OrderReturnPolicy', 'Coupon', 'CouponRedemption'] : []), ...(finance ? ['PaymentAttempt'] : []), ...(manualPayments ? ['ManualPaymentConfirmation'] : []), ...(require('../automation/config').automationEnabled() ? ['TenantAutomationTask'] : []), ...(require('../factus/policy').factusEnabled() ? ['TenantFactusProfile', 'TenantFactusOperation'] : [])].map(name => require(`../../models/${name}`));
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
function matchesKey(index, key, options) {
  const textFields = Object.keys(key).filter(field => key[field] === 'text');
  if (!textFields.length) return JSON.stringify(index.key) === JSON.stringify(key);
  const normalized = {};
  let added = false;
  for (const [field, type] of Object.entries(key)) {
    if (type === 'text') {
      if (!added) { normalized._fts = 'text'; normalized._ftsx = 1; added = true; }
    } else normalized[field] = type;
  }
  const weights = options.weights || Object.fromEntries(textFields.map(field => [field, 1]));
  return JSON.stringify(index.key) === JSON.stringify(normalized) && JSON.stringify(stable(index.weights || {})) === JSON.stringify(stable(weights));
}
async function catalogIndexPlan(models = catalogModels()) {
  const missing = [], unsafeUnique = [], unscoped = [];
  for (const model of models) {
    let indexes;
    try { indexes = await model.collection.listIndexes().toArray(); }
    catch (error) { if (error.code !== 26) throw error; indexes = []; }
    const unscopedCount = await model.collection.countDocuments({ $nor: [{ tenantId: { $regex: TENANT_ID } }] });
    if (unscopedCount) unscoped.push({ collection: model.collection.name, count: unscopedCount });
    for (const index of indexes) {
      if (index.unique && index.name !== '_id_' && !('tenantId' in index.key)) unsafeUnique.push({ collection: model.collection.name, name: index.name, key: index.key });
    }
    for (const [key, options] of model.schema.indexes()) {
      if (!indexes.some(index => matchesKey(index, key, options) && Boolean(index.unique) === Boolean(options.unique) &&
        Boolean(index.sparse) === Boolean(options.sparse) && index.expireAfterSeconds === options.expireAfterSeconds &&
        (!options.collation || Object.entries(options.collation).every(([field, value]) => index.collation?.[field] === value)) &&
        JSON.stringify(stable(index.partialFilterExpression || {})) === JSON.stringify(stable(options.partialFilterExpression || {})))) {
        missing.push({ collection: model.collection.name, key, options });
      }
    }
  }
  return { ready: !missing.length && !unscoped.length && !unsafeUnique.length, missing, unscoped, unsafeUnique };
}
async function applyCatalogIndexes(models = catalogModels()) {
  const plan = await catalogIndexPlan(models);
  if (plan.unscoped.length || plan.unsafeUnique.length) throw new Error('CATALOG_MIGRATION_REVIEW_REQUIRED');
  for (const model of models) await model.createIndexes();
  const result = await catalogIndexPlan(models);
  if (!result.ready) throw new Error('CATALOG_INDEXES_NOT_READY');
  return result;
}
async function assertCatalogReady() {
  if (!(await catalogIndexPlan()).ready) throw new Error('El catálogo SaaS requiere revisar sus datos e índices antes del arranque.');
}
module.exports = { catalogModels, catalogIndexPlan, applyCatalogIndexes, assertCatalogReady };
