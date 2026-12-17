// backend/models/Order.js
const mongoose = require('mongoose');

const { createOrderSchema } = require('./order/orderSchema');
const { registerOrderHooks } = require('./order/registerOrderHooks');
const { registerOrderIndexes } = require('./order/registerOrderIndexes');

const OrderSchema = createOrderSchema();

const { installTenantScope, finalizeTenantIndexes } = require('../saas/catalog/tenantPersistence');
installTenantScope(OrderSchema, { modelName: 'Order', lookups: require('../saas/orders/orderScope').ordersTenancyEnabled() ? ['electronicinvoices'] : [] });

registerOrderIndexes(OrderSchema);
registerOrderHooks(OrderSchema);

OrderSchema.set('toJSON', {
  virtuals: true,
  versionKey: false,
  transform(_doc, ret) {
    delete ret.__v;
    return ret;
  },
});
OrderSchema.set('toObject', { virtuals: true, versionKey: false });

finalizeTenantIndexes(OrderSchema);

module.exports = mongoose.models.Order || mongoose.model('Order', OrderSchema);
