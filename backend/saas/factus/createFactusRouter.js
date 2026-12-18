'use strict';
const express = require('express');
const Task = require('../../models/TenantAutomationTask');
const Operation = require('../../models/TenantFactusOperation');
const Profile = require('../../models/TenantFactusProfile');
const Branch = require('../../models/Branch');
const requirePermission = require('../../middleware/requirePermission');
const adminAccessGate = require('../../middleware/adminAccessGate');
const { getProfile, saveProfile, synchronize, activate } = require('./profiles');
const { fields, objectId, fail } = require('./policy');
const { financialOrder, validateRemote } = require('./operations');
const { createTransport, document } = require('./transport');
const { assertProductionPayment } = require('./environment');
const { decodeFactusBase64Document, extractFactusDownloadPayload } = require('../../lib/dian/providers/factus/factusDocuments');
function createFactusRouter({ transportOptions } = {}) {
  const router = express.Router();
  router.get('/profile', requirePermission('billing:settings'), async (req, res) => res.json({ data: await getProfile() }));
  router.get('/branches', requirePermission('billing:settings'), async (req, res) => res.json({ data: await Branch.find({ active: true, deletedAt: null }).select('_id name settings.allowElectronicInvoice').lean() }));
  // Audit snapshots must receive masked values even when validation fails.
  router.put('/profile', requirePermission('billing:settings'), (req, res, next) => {
    res.locals.factusInput = req.body;
    req.body = { ...req.body };
    for (const field of ['clientId', 'clientSecret', 'username', 'password']) if (field in req.body) req.body[field] = '[dato protegido]';
    next();
  }, adminAccessGate, async (req, res) => res.json({ data: await saveProfile(res.locals.factusInput) }));
  router.post('/verify', requirePermission('billing:settings'), adminAccessGate, async (req, res) => res.json({ data: await synchronize(req.body, transportOptions) }));
  router.post('/activation', requirePermission('billing:settings'), adminAccessGate, async (req, res) => res.json({ data: await activate(req.body) }));
  router.get('/jobs', async (req, res) => {
    if (Object.keys(req.query).some(k => k !== 'after')) fail('FACTUS_INVALID_FIELDS', 'Consulta inválida.', 400);
    const after = req.query.after ? objectId(req.query.after) : null;
    const tasks = await Task.find({ kind: { $in: ['invoice', 'credit_note'] }, ...(after ? { _id: { $lt: after } } : {}) }).select('_id kind fiscalEnvironment order status attempts lastCode nextAttemptAt').sort({ _id: -1 }).limit(51).lean();
    const rows = tasks.slice(0, 50);
    const ops = await Operation.find({ task: { $in: rows.map(r => r._id) } }).select('_id task status environment number invoice totals').lean();
    const byTask = new Map(ops.map(op => [String(op.task), op]));
    const profile = await Profile.findOne({ active: true }).select('environment').lean();
    res.json({ data: { environment: profile?.environment || 'sandbox', rows: rows.map(row => ({ ...row, fiscalEnvironment: row.fiscalEnvironment || 'sandbox', operation: byTask.get(String(row._id)) || null })), nextCursor: tasks.length > 50 ? String(rows.at(-1)._id) : null } });
  });
  router.post('/orders/:id/invoice', requirePermission('billing:create'), adminAccessGate, async (req, res) => {
    objectId(req.params.id); fields(req.body, []);
    const profile = await Profile.findOne({ active: true, enabled: true, verifiedAt: { $ne: null } }).lean();
    if (!profile) fail('FACTUS_PROFILE_NOT_VERIFIED');
    const { order, evidence } = await financialOrder(req.params.id, null, profile);
    assertProductionPayment(profile, evidence);
    const previous = await Task.findOne({ key: `invoice:${evidence._id}` }).lean();
    if (previous && (previous.fiscalEnvironment || 'sandbox') !== profile.environment) fail('FACTUS_ENVIRONMENT_MISMATCH');
    await Task.updateOne({ key: `invoice:${evidence._id}` }, { $setOnInsert: { key: `invoice:${evidence._id}`, kind: 'invoice', order: order._id,
      evidence: evidence._id, fiscalEnvironment: profile.environment, fiscalProfile: profile._id, status: 'blocked', lastCode: 'TENANT_POST_PAYMENT_NOT_READY' } }, { upsert: true });
    res.status(202).json({ ok: true, queued: true });
  });
  router.post('/invoices/:id/credit-note', requirePermission('billing:credit_note'), adminAccessGate, async (req, res) => {
    objectId(req.params.id); fields(req.body, ['reason', 'confirmed', 'environment']);
    if (req.body.confirmed !== true || typeof req.body.reason !== 'string' || req.body.reason.trim().length < 8 || req.body.reason.length > 250) fail('FACTUS_CREDIT_NOTE_CONFIRMATION_REQUIRED', 'Confirma la nota crédito total de prueba y registra el motivo.', 400);
    const original = await Operation.findOne({ kind: 'invoice', invoice: req.params.id, status: 'accepted' }).lean();
    if (!original) fail('FACTUS_INVOICE_NOT_FOUND', 'No se encontró la factura de este negocio.', 404);
    const environment = original.environment || 'sandbox';
    if ((req.body.environment !== undefined && req.body.environment !== environment) || (environment === 'production' && req.body.environment !== 'production')) fail('FACTUS_ENVIRONMENT_MISMATCH', 'Confirma expresamente el entorno del documento original.', 400);
    const key = `credit_note:${original.order}`, reason = req.body.reason.trim();
    const previous = await Task.findOne({ key }).lean();
    if (previous && previous.reason !== reason) fail('FACTUS_CREDIT_NOTE_CONFLICT', 'La nota crédito ya está registrada con otro motivo.');
    try { await Task.updateOne({ key }, { $setOnInsert: { key, kind: 'credit_note', order: original.order, reason, fiscalEnvironment: environment,
      status: 'pending', nextAttemptAt: new Date() } }, { upsert: true }); }
    catch (error) { if (error.code !== 11000) throw error; fail('FACTUS_CREDIT_NOTE_CONFLICT'); }
    if ((await Task.findOne({ key }).lean()).reason !== reason) fail('FACTUS_CREDIT_NOTE_CONFLICT');
    res.status(202).json({ ok: true, queued: true });
  });
  router.post('/jobs/:id/retry', requirePermission('billing:retry'), adminAccessGate, async (req, res) => {
    objectId(req.params.id); fields(req.body, []);
    const job = await Task.findOne({ _id: req.params.id, kind: { $in: ['invoice', 'credit_note'] } }).lean();
    if (!job) fail('FACTUS_JOB_NOT_FOUND', 'No se encontró la tarea.', 404);
    const changed = await Task.updateOne({ _id: job._id, status: 'dead' }, { $set: { status: 'pending', attempts: 0,
      nextAttemptAt: new Date(), leaseToken: '', leaseUntil: null, lastCode: '', lastRetryBy: req.adminUserId }, $inc: { manualRetries: 1 } });
    if (!changed.matchedCount) fail('FACTUS_RETRY_UNAVAILABLE', 'La tarea no está detenida o ya cambió de estado.');
    res.status(202).json({ ok: true });
  });
  router.get('/operations/:id/:type', requirePermission('billing:download'), async (req, res) => {
    objectId(req.params.id);
    if (!['pdf', 'xml'].includes(req.params.type)) fail('FACTUS_DOCUMENT_TYPE_INVALID', 'Documento inválido.', 400);
    const op = await Operation.findOne({ _id: req.params.id, status: 'accepted' }).select('+payload +customer').lean();
    if (!op) fail('FACTUS_DOCUMENT_NOT_FOUND', 'El documento no está validado en este negocio.', 404);
    const original = await Profile.findById(op.profile).select('+credentials').lean();
    if (!original?.verifiedAt || original.environment !== (op.environment || 'sandbox')) fail('FACTUS_PROFILE_NOT_VERIFIED');
    const active = await Profile.findOne({ active: true }).select('+credentials').lean();
    const client = createTransport(active?.environment === original.environment && active?.accountKey && active.accountKey === original.accountKey ? active : original, transportOptions);
    const resource = op.kind === 'invoice' ? 'bills' : 'credit-notes';
    const remote = document(await client.request('GET', `/v2/${resource}/${encodeURIComponent(op.number)}`));
    validateRemote(op, remote);
    if (remote.is_validated !== true) fail('FACTUS_DOCUMENT_NOT_VALIDATED');
    const result = await client.request('GET', `/v2/${resource}/${encodeURIComponent(op.number)}/download-${req.params.type}`, undefined, 12 * 1024 * 1024);
    const buffer = decodeFactusBase64Document(extractFactusDownloadPayload(result, req.params.type).encoded, req.params.type);
    if (!buffer || buffer.length > 8 * 1024 * 1024) fail('FACTUS_DOCUMENT_INVALID', 'Factus no devolvió un documento válido.', 502);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': req.params.type === 'pdf' ? 'application/pdf' : 'application/xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${original.environment}-${op.kind}-${op.number}.${req.params.type}"` });
    res.send(buffer);
  });
  return router;
}
module.exports = { createFactusRouter };
