'use strict';
const mongoose = require('mongoose');
const Attempt = require('../../models/PaymentAttempt');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
async function listPaymentAttempts(params = {}) {
  const limit = Number(params.limit ?? 20), page = Number(params.page ?? 1);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(page) || page < 1 || page > 10000) throw new TenantAccessError('INVALID_PAYMENT_PAGE', 'Revisa la paginación.', 400);
  const filter = {};
  if (params.state) {
    if (!Attempt.PAYMENT_ATTEMPT_STATES.includes(params.state)) throw new TenantAccessError('INVALID_PAYMENT_STATE', 'Estado de intento de pago inválido.', 400);
    filter.state = params.state;
  }
  if (params.orderId) {
    if (!/^[a-f0-9]{24}$/i.test(params.orderId)) throw new TenantAccessError('INVALID_PAYMENT_ORDER', 'Pedido inválido.', 400);
    filter.order = new mongoose.Types.ObjectId(params.orderId);
  }
  const [result = {}] = await Attempt.aggregate([
    { $match: filter },
    { $lookup: { from: 'orders', let: { orderId: '$order' }, pipeline: [
      { $match: { $expr: { $eq: ['$_id', '$$orderId'] } } }, { $project: { orderNumber: 1 } }, { $limit: 1 },
    ], as: '_order' } },
    { $match: { '_order.0': { $exists: true } } },
    { $sort: { issuedAt: -1, _id: -1 } },
    { $facet: { total: [{ $count: 'value' }], rows: [{ $skip: (page - 1) * limit }, { $limit: limit }, { $project: {
      _id: 1, provider: 1, order: 1, orderNumber: { $arrayElemAt: ['$_order.orderNumber', 0] }, amountInCents: 1, currency: 1,
      state: 1, active: 1, issuedAt: 1, finalizedAt: 1, reconciliationRequired: '$reconciliation.required',
    } }] } },
  ]).option({ maxTimeMS: 15000 });
  const total = result.total?.[0]?.value || 0;
  return { rows: (result.rows || []).map(({ _id, order, ...row }) => ({ ...row, id: String(_id), orderId: String(order) })), total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}
module.exports = { listPaymentAttempts };
