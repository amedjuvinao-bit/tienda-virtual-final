'use strict';
const mongoose = require('mongoose');
const AdminUser = require('./AdminUser');
const { installCustomerScope, finalizeCustomerIndexes } = require('../saas/customers/customerScope');
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminUser', required: true, immutable: true },
  customerSavedSegments: { type: [AdminUser.schema.path('customerSavedSegments').schema.clone()], default: [] },
}, { timestamps: true, optimisticConcurrency: true, collection: 'tenant_customer_preferences', autoIndex: false, autoCreate: false });
schema.index({ userId: 1 }, { unique: true });
installCustomerScope(schema, 'TenantCustomerPreferences');
finalizeCustomerIndexes(schema);
module.exports = mongoose.models.TenantCustomerPreferences || mongoose.model('TenantCustomerPreferences', schema);
