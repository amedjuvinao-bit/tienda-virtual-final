'use strict';
const mongoose = require('mongoose');
const Invoice = require('../../models/ElectronicInvoice');
const Order = require('../../models/Order');
const Evidence = require('../../models/ManualPaymentConfirmation');
const Branch = require('../../models/Branch');
const Customer = require('../../models/Customer');
const Product = require('../../models/Product');
const Operation = require('../../models/TenantFactusOperation');
const Task = require('../../models/TenantAutomationTask');
const { currentScope } = require('../catalog/tenantPersistence');
const { isBillableOrder, buildCustomerSnapshot, calculateTotals, assertTotalsReconciled } = require('../../services/electronicInvoiceIssuanceService');
const { buildFactusInvoicePayload, buildFactusCreditNotePayload } = require('../../lib/dian/providers/factus/factusPayloads');
const { fail } = require('./policy');
const { assertProductionPayment } = require('./environment');
const { needsFactusLastName } = require('../../lib/billing/factusCustomerValidation');
async function financialOrder(id, session, profile) {
  const order = await Order.findOne({ _id: id, source: 'manual', 'payment.provider': 'manual', 'payment.status': 'paid' }).session(session).lean();
  if (!order || !isBillableOrder(order)) fail('FACTUS_ORDER_NOT_BILLABLE', 'Solo se admiten pedidos manuales pagados con inventario confirmado.');
  if (profile && !profile.branchIds?.some(id => String(id) === String(order.branch))) fail('FACTUS_BRANCH_DISABLED', 'Esta sede no está seleccionada en la configuración de Factus.');
  const evidence = await Evidence.findOne({ _id: order.payment?.manualConfirmation?.evidence, order: id }).session(session).lean();
  if (!evidence || evidence.amountInCents !== Math.round(order.total * 100) || evidence.currency !== 'COP') fail('FACTUS_PAYMENT_EVIDENCE_INVALID');
  if (profile) assertProductionPayment(profile, evidence);
  if (!await Branch.exists({ _id: order.branch, active: true, deletedAt: null, 'settings.allowElectronicInvoice': true }).session(session)) fail('FACTUS_BRANCH_DISABLED', 'Habilita esta sede para facturación.');
  if (order.customer?.customerId && !await Customer.exists({ _id: order.customer.customerId, deletedAt: null }).session(session)) fail('FACTUS_CUSTOMER_INVALID');
  const ids = [...new Set(order.items.map(item => String(item.productId)))];
  if (await Product.countDocuments({ _id: { $in: ids } }).session(session) !== ids.length) fail('FACTUS_PRODUCT_INVALID');
  return { order, evidence };
}
async function prepareOperation(task, profile, ownership) {
  if ((task.fiscalEnvironment || 'sandbox') !== profile.environment) fail('FACTUS_ENVIRONMENT_MISMATCH', 'La tarea conserva su entorno original; no puede trasladarse entre pruebas y producción.');
  const session = await mongoose.startSession(); let operation;
  try { await session.withTransaction(async () => {
    if (!await Task.exists(ownership).session(session)) fail('FACTUS_LEASE_LOST');
    operation = await Operation.findOne({ task: task._id }).select('+payload +orderSnapshot +customer').session(session).lean();
    if (operation) return;
    let order, customer, totals, invoice, payload;
    const kind = task.kind, reference = `t:${currentScope().tenantId}:${profile.environment}:${kind === 'invoice' ? 'invoice' : 'credit'}:${task.order}`;
    const rangeId = kind === 'invoice' ? profile.invoiceRangeId : profile.creditNoteRangeId;
    const range = profile.ranges.find(r => r.id === rangeId && r.eligible && r.document === (kind === 'invoice' ? '21' : '22'));
    if (!range) fail('FACTUS_RANGE_INVALID');
    if (kind === 'invoice') {
      const source = await financialOrder(task.order, session, profile); order = source.order;
      if (String(source.evidence._id) !== String(task.evidence)) fail('FACTUS_PAYMENT_EVIDENCE_INVALID');
      if (await Invoice.findOne({ orderId: order._id }).session(session).lean()) fail('FACTUS_EXISTING_DOCUMENT_REVIEW', 'El pedido tiene un documento anterior que requiere revisión.');
      customer = buildCustomerSnapshot(order, { requireMunicipality: true });
      if (needsFactusLastName(customer)) fail('FACTUS_CUSTOMER_LAST_NAME_REQUIRED', 'Corrige el apellido fiscal del comprador antes de emitir.');
      totals = calculateTotals(order); assertTotalsReconciled(order, totals);
      if (totals.currency !== 'COP') fail('FACTUS_CURRENCY_UNAVAILABLE');
      payload = buildFactusInvoicePayload({ order, customerSnapshot: customer });
      [invoice] = await Invoice.create([{ orderId: order._id, orderNumber: order.orderNumber, idempotencyKey: `electronic-invoice:order:${order._id}`, required: true,
        status: 'processing', customer, totals, dianResponse: { environment: profile.environment === 'production' ? '1' : '2', stage: 'tenant_factus_' + profile.environment }, emission: { state: 'processing', source: 'tenant_factus', initiatedBy: 'system' }, provider: { name: 'factus', referenceCode: reference } }], { session });
    } else {
      const original = await Operation.findOne({ kind: 'invoice', order: task.order, status: 'accepted' }).select('+payload +orderSnapshot +customer').session(session).lean();
      if (!original || String(original.profile) !== String(profile._id) || (original.environment || 'sandbox') !== profile.environment) fail('FACTUS_ORIGINAL_PROFILE_REQUIRED');
      invoice = await Invoice.findOne({ _id: original.invoice, orderId: original.order, status: 'accepted' }).session(session).lean();
      if (!invoice || invoice.creditNotes.length) fail('FACTUS_CREDIT_NOTE_UNAVAILABLE');
      order = original.orderSnapshot; customer = original.customer; totals = original.totals;
      payload = buildFactusCreditNotePayload({ electronicInvoice: invoice, order, type: 'total', reasonCode: '2', reasonText: task.reason,
        billNumber: invoice.invoiceNumber, referenceCode: reference, numberingRangeId: rangeId });
    }
    payload.reference_code = reference; payload.numbering_range_id = rangeId; payload.send_email = false;
    [operation] = await Operation.create([{ kind, environment: profile.environment, task: task._id, order: task.order, invoice: invoice._id, profile: profile._id, issuerNit: profile.issuerNit, reference,
      payload, orderSnapshot: order, customer, totals, rangeId, prefix: range.prefix, reason: task.reason || '' }], { session });
    operation = operation.toObject();
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }); }
  finally { await session.endSession(); }
  return operation;
}
function validateRemote(op, doc) {
  const hash = (op.kind === 'invoice' ? doc.cufe : doc.cude || doc.cufe) || '', number = String(doc.number || '');
  if (String(doc.company?.nit || '') !== op.issuerNit || doc.reference_code !== op.reference || !/^[a-zA-Z0-9_-]{1,160}$/.test(number) || (op.prefix && !number.startsWith(op.prefix)) ||
      Math.round(Number(doc.total) * 100) !== Math.round(op.totals.total * 100) ||
      String(doc.customer?.identification) !== String(op.payload.customer.identification) ||
      (doc.numbering_range?.id !== undefined && Number(doc.numbering_range.id) !== op.rangeId) ||
      (op.kind === 'credit_note' && (doc.bill_number || doc.bill?.number) !== op.payload.bill_number) ||
      (doc.is_validated === true && !/^[a-f\d]{96}$/i.test(hash))) fail('FACTUS_REMOTE_IDENTITY_MISMATCH', 'La respuesta fiscal no coincide con el documento de este negocio.');
  return { number, hash, validated: doc.is_validated === true };
}
async function finishOperation(op, doc, ownership) {
  const remote = validateRemote(op, doc), session = await mongoose.startSession();
  try { await session.withTransaction(async () => {
    const owned = await Task.updateOne(ownership, { $set: { status: remote.validated ? 'completed' : 'pending', leaseToken: '', leaseUntil: null,
      nextAttemptAt: new Date(Date.now() + 30_000), lastCode: remote.validated ? '' : 'FACTUS_VALIDATION_PENDING' } }, { session });
    if (owned.matchedCount !== 1) fail('FACTUS_LEASE_LOST');
    await Operation.updateOne({ _id: op._id }, { $set: { status: remote.validated ? 'accepted' : 'sent', number: remote.number, fiscalHash: remote.hash } }, { session });
    if (op.kind === 'invoice') {
      await Invoice.updateOne({ _id: op.invoice, orderId: op.order }, { $set: { status: remote.validated ? 'accepted' : 'sent', invoiceNumber: remote.number,
        cufe: remote.hash, provider: { name: 'factus', referenceCode: op.reference, number: remote.number, cufe: remote.hash, isValidated: remote.validated, status: remote.validated ? 'validated' : 'sent' },
        'emission.state': remote.validated ? 'completed' : 'reconciliation_pending', acceptedAt: remote.validated ? new Date() : null } }, { session });
      await Order.updateOne({ _id: op.order }, { $set: { 'paymentProcessing.invoice.status': remote.validated ? 'scheduled' : 'pending',
        'paymentProcessing.invoice.outcomeCode': remote.validated ? 'TENANT_FACTUS_ACCEPTED' : 'TENANT_FACTUS_PENDING' } }, { session });
    } else if (remote.validated) {
      await Invoice.updateOne({ _id: op.invoice, 'creditNotes.referenceCode': { $ne: op.reference } }, { $push: { creditNotes: { _id: op._id,
        idempotencyKey: op.reference, referenceCode: op.reference, type: 'total', status: 'validated', reasonCode: '2', reasonText: op.reason,
        billNumber: op.payload.bill_number, totalAmount: op.totals.total, provider: { name: 'factus', number: remote.number, cude: remote.hash, isValidated: true },
        emission: { state: 'completed' } } } }, { session });
    }
  }); } finally { await session.endSession(); }
  return remote;
}
module.exports = { prepareOperation, finishOperation, validateRemote, financialOrder };
