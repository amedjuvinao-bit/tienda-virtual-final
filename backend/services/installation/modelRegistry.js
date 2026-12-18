'use strict';

const { createHash } = require('node:crypto');

// Use the application's schema definitions, including their unique, partial
// and TTL indexes. Do not run migration scripts or drop existing indexes.
function installationModels(mongoose) {
  // Literal imports keep every model visible to the CommonJS dependency check.
  require('../../models/AdminAuditLog');
  require('../../models/AdminLoginAudit');
  require('../../models/AdminRole');
  require('../../models/AdminSecurityAlert');
  require('../../models/AdminSession');
  require('../../models/AdminTwoFactorChallenge');
  require('../../models/AdminUser');
  require('../../models/BackupPreference');
  require('../../models/BillingActivationState');
  require('../../models/BillingInvoiceRecoveryTask');
  require('../../models/Branch');
  require('../../models/Cart');
  require('../../models/CashJourneyClose');
  require('../../models/CashSession');
  require('../../models/City');
  require('../../models/ConsumerCase');
  require('../../models/Counter');
  require('../../models/Country');
  require('../../models/Coupon');
  require('../../models/CouponRedemption');
  require('../../models/Customer');
  require('../../models/CustomerAuditEvent');
  require('../../models/CustomerFollowUp');
  require('../../models/DashboardGoal');
  require('../../models/ElectronicInvoice');
  require('../../models/Favorite');
  require('../../models/FinanceBudget');
  require('../../models/FinanceCostCenter');
  require('../../models/FinanceExpense');
  require('../../models/FinancePeriodClose');
  require('../../models/IdempotencyKey');
  require('../../models/InstagramFeedPage');
  require('../../models/InstagramSettings');
  require('../../models/InventoryMovement');
  require('../../models/InventoryReservation');
  require('../../models/InventoryStock');
  require('../../models/MailSettings');
  require('../../models/ManualPaymentConfirmation');
  require('../../models/NewsletterConsentEvent');
  require('../../models/Order');
  require('../../models/OrderCustomerNotification');
  require('../../models/OrderEvent');
  require('../../models/OrderNote');
  require('../../models/OrderRefund');
  require('../../models/OrderReturn');
  require('../../models/OrderReturnPolicy');
  require('../../models/Page');
  require('../../models/PaymentAttempt');
  require('../../models/PosHeldSale');
  require('../../models/Product');
  require('../../models/ProductTaxonomy');
  require('../../models/Region');
  require('../../models/ShippingOperation');
  require('../../models/ShippingSettings');
  require('../../models/ShippingWebhookEvent');
  require('../../models/SiteSettings');
  require('../../models/StoreCredit');
  require('../../models/StoreCreditUsage');
  require('../../models/Subscriber');
  require('../../models/TenantAutomationTask');
  require('../../models/TenantFactusProfile');
  require('../../models/TenantFactusOperation');
  require('../../models/TenantCatalogAuditLog');
  require('../../models/TenantCatalogState');
  require('../../models/TenantCustomerPreferences');
  require('../../models/TiktokFeedPage');
  require('../../models/TiktokSettings');
  return mongoose.modelNames().sort().map(name => mongoose.model(name));
}

function indexManifest(models) {
  return models.map(model => ({ model: model.modelName, collection: model.collection.name,
    indexes: model.schema.indexes().map(([key, options]) => ({ key, options: { ...options, background: undefined } })),
  }));
}

function manifestFingerprint(models) {
  return createHash('sha256').update(JSON.stringify(indexManifest(models))).digest('hex');
}

async function createInstallationIndexes(models) {
  for (const model of models) {
    await model.createCollection();
    await model.createIndexes();
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

async function missingInstallationIndexes(models) {
  const missing = [];
  for (const model of models) {
    const actual = await model.collection.listIndexes().toArray();
    for (const [key, options] of model.schema.indexes()) {
      const textFields = Object.keys(key).filter(field => key[field] === 'text');
      const weights = Object.fromEntries(textFields.map(field => [field, options.weights?.[field] || 1]));
      const sameKey = index => textFields.length
        ? index.key._fts === 'text' && JSON.stringify(canonical(index.weights || {})) === JSON.stringify(canonical(weights))
        : JSON.stringify(index.key) === JSON.stringify(key);
      const same = actual.some(index => sameKey(index) &&
        (!options.name || index.name === options.name) &&
        Boolean(index.unique) === Boolean(options.unique) &&
        Boolean(index.sparse) === Boolean(options.sparse) &&
        Boolean(index.hidden) === Boolean(options.hidden) &&
        index.expireAfterSeconds === options.expireAfterSeconds &&
        JSON.stringify(canonical(index.partialFilterExpression)) === JSON.stringify(canonical(options.partialFilterExpression)));
      if (!same) missing.push({ model: model.modelName, key });
    }
  }
  return missing;
}

module.exports = { installationModels, indexManifest, manifestFingerprint, createInstallationIndexes, missingInstallationIndexes };
