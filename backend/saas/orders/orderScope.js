'use strict';

const { currentTenant, installTenantScope, finalizeTenantIndexes } = require('../catalog/tenantPersistence');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const enabled = String(process.env.SAAS_ORDERS_ENABLED || 'false').trim() === 'true';
const ORDER_PERMISSIONS = Object.freeze(['orders:view', 'orders:create', 'orders:status', 'orders:mark_printed',
  'orders:archive', 'orders:tags', 'orders:customer_data', 'orders:notes', 'orders:export', 'orders:bulk',
  'carts:view', 'carts:export', 'carts:delete', 'carts:recover']);
const MANUAL_STATUSES = Object.freeze(['pending', 'processing', 'cancelled', 'failed']);
function ordersTenancyEnabled() { return enabled; }
function installOrderScope(schema, modelName) { if (enabled) installTenantScope(schema, { modelName }); }
function finalizeOrderIndexes(schema) { if (enabled) finalizeTenantIndexes(schema); }
function assertOrderStatusReady(order, status) {
  if (!enabled) return;
  currentTenant();
  if (!MANUAL_STATUSES.includes(status) || order.source !== 'manual' ||
      !['pending_manual', 'cancelled', 'failed'].includes(order.payment?.status) ||
      order.storeCredit?.applied === true || order.storeCredit?.usage || Number(order.storeCredit?.amount || 0) > 0 ||
      order.coupon?.coupon || order.coupon?.redemption || order.coupon?.code) {
    throw new TenantAccessError('ORDER_SETTLEMENT_NOT_READY', 'Esta operación requiere adaptar los pagos y sus recursos por negocio.', 409);
  }
}
module.exports = { ordersTenancyEnabled, installOrderScope, finalizeOrderIndexes, assertOrderStatusReady, ORDER_PERMISSIONS, MANUAL_STATUSES };
