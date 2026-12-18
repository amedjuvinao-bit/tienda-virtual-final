'use strict';
const Branch = require('../../models/Branch');
const Product = require('../../models/Product');
const Customer = require('../../models/Customer');
const Reservation = require('../../models/InventoryReservation');
const Stock = require('../../models/InventoryStock');
const { catalogTenancyEnabled, currentTenant } = require('../catalog/tenantPersistence');
const { manualPaymentsTenancyEnabled } = require('./manualPaymentScope');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const DEFERRED_CODE = 'TENANT_POST_PAYMENT_NOT_READY';
const id = value => String(value?._id || value || '');
function reject(code, message) { throw new TenantAccessError(code, message, 409); }
function assertManualPaymentTenantActor(actor) {
  if (!catalogTenancyEnabled()) return;
  const context = currentTenant();
  if (!manualPaymentsTenancyEnabled()) throw new TenantAccessError('TENANT_MANUAL_PAYMENT_NOT_READY', 'La confirmación manual todavía no está habilitada para este negocio.', 503);
  if (!['owner', 'admin'].includes(context.role) || id(actor.id) !== context.userId || actor.role !== context.role) throw new TenantAccessError('TENANT_MANUAL_PAYMENT_FORBIDDEN', 'No tienes permiso para confirmar pagos en este negocio.', 403);
}
function allocationKey(item) {
  return [id(item.reservationItem || item._id), id(item.inventoryStock), id(item.product), id(item.branch), item.variantKey || 'default__default', Number(item.quantity)].join('|');
}
async function assertTenantManualOrder(order, { session, now }) {
  if (!catalogTenancyEnabled()) return;
  currentTenant();
  if (order.source !== 'manual' || order.saleType !== 'manual_order' || order.payment?.provider !== 'manual') reject('TENANT_MANUAL_ORDER_REQUIRED', 'Solo se admiten pedidos creados mediante el formulario manual del negocio.');
  if (order.storeCredit?.applied || order.storeCredit?.usage || Number(order.storeCredit?.amount || 0) > 0 || order.coupon?.coupon || order.coupon?.redemption || order.coupon?.code) reject('TENANT_MANUAL_SETTLEMENT_UNAVAILABLE', 'Este pedido utiliza recursos de pago pendientes de adaptación por negocio.');
  const branch = await Branch.findOne({ _id: order.branch, active: true, status: 'active', deletedAt: null, 'settings.allowManualOrders': true }).session(session).lean();
  if (!branch) reject('TENANT_MANUAL_BRANCH_UNAVAILABLE', 'La sede del pedido no está disponible para ventas manuales en este negocio.');
  if (!order.customer?.customerId || !await Customer.exists({ _id: order.customer.customerId, deletedAt: null }).session(session)) reject('TENANT_MANUAL_CUSTOMER_UNAVAILABLE', 'El cliente del pedido no está disponible en este negocio.');
  const products = [...new Set((order.items || []).map(item => id(item.productId || item.product || item._id)))];
  if (!products.length || products.some(value => !/^[a-f0-9]{24}$/i.test(value)) || await Product.countDocuments({ _id: { $in: products } }).session(session) !== products.length) reject('TENANT_MANUAL_PRODUCT_UNAVAILABLE', 'Revisa los productos del pedido dentro de este negocio.');
  const allocations = order.inventoryAllocations || [];
  if (!order.inventoryControl?.reservationRequired) {
    if (allocations.length || order.inventoryControl?.reservationId || await Reservation.exists({ order: order._id }).session(session)) reject('TENANT_MANUAL_RESERVATION_MISMATCH', 'La información de reserva del pedido requiere revisión.');
    return;
  }
  const reservationId = order.inventoryControl.reservationId;
  if (!reservationId) reject('TENANT_MANUAL_RESERVATION_REQUIRED', 'El pedido requiere una reserva de inventario válida.');
  const reservation = await Reservation.findOne({ _id: reservationId, order: order._id, orderNumber: order.orderNumber }).session(session).lean();
  if (!reservation || reservation.status !== 'pending' || !reservation.items?.length) reject('TENANT_MANUAL_RESERVATION_MISMATCH', 'La reserva no pertenece a este pedido o ya no está pendiente.');
  if (!reservation.expiresAt || new Date(reservation.expiresAt).getTime() <= now.getTime() || !order.inventoryControl.reservationExpiresAt || new Date(order.inventoryControl.reservationExpiresAt).getTime() <= now.getTime()) reject('RESERVATION_EXPIRED', 'La reserva venció. Revisa el pedido antes de registrar el pago.');
  const expected = reservation.items.map(allocationKey).sort(), actual = allocations.map(allocationKey).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual) || allocations.some(item => id(item.reservation) !== id(reservationId))) reject('TENANT_MANUAL_ALLOCATION_MISMATCH', 'La asignación de inventario no coincide con la reserva del pedido.');
  const reservedProducts = [...new Set(reservation.items.map(item => id(item.product)))];
  if (await Product.countDocuments({ _id: { $in: reservedProducts } }).session(session) !== reservedProducts.length) reject('TENANT_MANUAL_PRODUCT_UNAVAILABLE', 'Un producto reservado no pertenece a este negocio.');
  const stocks = await Stock.find({ _id: { $in: reservation.items.map(item => item.inventoryStock) }, active: true, deletedAt: null })
    .select('_id product branch variantKey').session(session).lean();
  const byStock = new Map(stocks.map(stock => [id(stock), stock]));
  for (const item of reservation.items) {
    if (id(item.branch) !== id(order.branch) || !Number.isInteger(item.quantity) || item.quantity <= 0) reject('TENANT_MANUAL_RESERVATION_MISMATCH', 'La sede o las cantidades de la reserva requieren revisión.');
    const stock = byStock.get(id(item.inventoryStock));
    if (!stock || id(stock.product) !== id(item.product) || id(stock.branch) !== id(item.branch) || stock.variantKey !== item.variantKey) reject('TENANT_MANUAL_STOCK_UNAVAILABLE', 'Las existencias reservadas no están disponibles en este negocio.');
  }
}
function deferTenantManualEffects(order) {
  if (!catalogTenancyEnabled()) return;
  for (const stage of ['invoice', 'fulfillment']) order.paymentProcessing[stage].outcomeCode = DEFERRED_CODE;
}
function deferredManualPaymentResult(result, order) {
  return { confirmed: result.duplicate !== true, duplicate: result.duplicate === true, order,
    postCommit: { status: 'deferred', scheduled: false, code: DEFERRED_CODE, ...(require('../factus/policy').factusEnabled() ? { fiscalTasks: 'sandbox_pending' } : {}) }, postCommitWarning: null };
}
module.exports = { assertManualPaymentTenantActor, assertTenantManualOrder, deferTenantManualEffects, deferredManualPaymentResult, DEFERRED_CODE };
