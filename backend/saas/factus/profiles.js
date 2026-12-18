'use strict';
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const Profile = require('../../models/TenantFactusProfile');
const Branch = require('../../models/Branch');
const { currentTenant } = require('../catalog/tenantPersistence');
const { encrypt, open } = require('./credentials');
const { createTransport, list, lastPage } = require('./transport');
const { normalizeFactusRange, publicRange } = require('../../services/billingNumberingRangeService');
const { fields, fail, objectId, assertFactusEnabled } = require('./policy');
const { environmentOf } = require('./environment');
const CREDENTIALS = ['clientId', 'clientSecret', 'username', 'password'];
function publicProfile(p) { return p ? { id: String(p._id), revision: p.revision, environment: p.environment, issuerNit: p.issuerNit,
  configured: true, verifiedAt: p.verifiedAt, enabled: p.enabled, productionActivatedAt: p.productionActivatedAt, ranges: p.ranges, invoiceRangeId: p.invoiceRangeId, creditNoteRangeId: p.creditNoteRangeId,
  branchIds: (p.branchIds || []).map(String) } : { revision: 0, configured: false, environment: 'sandbox', enabled: false, ranges: [], branchIds: [] }; }
async function getProfile() { return publicProfile(await Profile.findOne({ active: true }).lean()); }
async function saveProfile(input) {
  assertFactusEnabled(); fields(input, ['revision', 'issuerNit', 'environment', ...CREDENTIALS]);
  if (input.environment !== undefined) environmentOf(input.environment);
  if (!Number.isSafeInteger(input.revision) || input.revision < 0 || !/^\d{5,15}$/.test(input.issuerNit || '')) fail('FACTUS_PROFILE_FIELDS_INVALID', 'Indica la revisión vigente y el NIT sin dígito de verificación.', 400);
  const actor = currentTenant();
  const session = await mongoose.startSession(); let result;
  try {
    await session.withTransaction(async () => {
      const previous = await Profile.findOne({ active: true }).select('+credentials').session(session).lean();
      if ((previous?.revision || 0) !== input.revision) fail('FACTUS_PROFILE_CONFLICT', 'La configuración cambió; vuelve a consultarla.');
      const environment = environmentOf(input.environment ?? previous?.environment ?? 'sandbox');
      const changingEnvironment = Boolean(previous && previous.environment !== environment);
      const old = previous && !changingEnvironment ? open(previous) : {};
      const id = new mongoose.Types.ObjectId(), credentials = {};
      for (const field of CREDENTIALS) {
        const value = input[field] === undefined || input[field] === '' ? old[field] : input[field];
        if (typeof value !== 'string' || !value.trim() || value.length > 1000) fail('FACTUS_CREDENTIAL_REQUIRED', changingEnvironment ? 'Al cambiar de entorno debes escribir sus cuatro credenciales; no se reutilizan las del entorno anterior.' : 'Completa las cuatro credenciales de Factus.', 400);
        credentials[field] = encrypt(value, id, field);
      }
      if (previous) await Profile.updateOne({ _id: previous._id, active: true }, { $set: { active: false, enabled: false } }, { session });
      [result] = await Profile.create([{ _id: id, revision: input.revision + 1, environment, issuerNit: input.issuerNit, credentials, createdBy: actor.userId }], { session });
    });
  } catch (error) { if (error.code === 11000) fail('FACTUS_PROFILE_CONFLICT', 'La configuración cambió; vuelve a consultarla.'); throw error; }
  finally { await session.endSession(); }
  return publicProfile(result);
}
function eligibleRange(row, kind, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const rawDocument = row?.document?.code || row?.document?.id || row?.document_code || row?.document;
  const knownDocument = ['21', '22'].includes(String(rawDocument)) || (typeof rawDocument === 'string' && /factura|nota.*cr/i.test(rawDocument));
  const normalized = publicRange(normalizeFactusRange(row, kind, { today }));
  return { ...normalized, eligible: knownDocument && normalized.eligible && [true, 1, '1'].includes(row.is_active) && !row.deleted_at && ![true, 1, '1'].includes(row.is_external) && (!normalized.startDate || normalized.startDate <= today) };
}
async function synchronize(input, options) {
  fields(input, ['revision']);
  const profile = await Profile.findOne({ active: true, revision: input.revision }).select('+credentials').lean();
  if (!profile) fail('FACTUS_PROFILE_CONFLICT');
  const client = createTransport(profile, options);
  const data = await client.request('GET', '/v2/companies');
  const company = data?.data?.company || data?.data || data;
  if (String(company.nit || company.identification || '') !== profile.issuerNit) fail('FACTUS_ISSUER_MISMATCH', 'El NIT no coincide con la empresa de estas credenciales.');
  const ranges = [];
  for (const kind of ['21', '22']) {
    for (let page = 1; page <= 3; page++) {
      const result = await client.request('GET', `/v2/numbering-ranges?filter[document]=${kind}&filter[is_active]=1&filter[per_page]=100&page=${page}`);
      if (!Number.isSafeInteger(lastPage(result)) || lastPage(result) > 3) fail('FACTUS_RANGE_PAGE_LIMIT');
      ranges.push(...list(result).map(row => eligibleRange(row, kind)));
      if (page >= lastPage(result)) break;
    }
  }
  if (new Set(ranges.map(r => r.id)).size !== ranges.length) fail('FACTUS_RANGES_AMBIGUOUS');
  const identity = open(profile);
  const accountKey = crypto.createHash('sha256').update(JSON.stringify([profile.environment, company.id || profile.issuerNit, profile.issuerNit, identity.clientId, identity.username])).digest('hex');
  const updated = await Profile.findOneAndUpdate({ _id: profile._id, active: true }, { $set: { ranges, companyId: String(company.id || profile.issuerNit), accountKey, verifiedAt: new Date(), enabled: false } }, { returnDocument: 'after' }).lean();
  if (!updated) fail('FACTUS_PROFILE_CONFLICT');
  return publicProfile(updated);
}
async function activate(input) {
  fields(input, ['revision', 'enabled', 'invoiceRangeId', 'creditNoteRangeId', 'branchIds', 'productionConfirmed']);
  if (typeof input.enabled !== 'boolean' || !Array.isArray(input.branchIds) || input.branchIds.length > 100 || new Set(input.branchIds).size !== input.branchIds.length) fail('FACTUS_ACTIVATION_INVALID', 'Selecciona las sedes y los rangos de numeración.', 400);
  input.branchIds.forEach(objectId);
  const session = await mongoose.startSession(); let result;
  try { await session.withTransaction(async () => {
    const p = await Profile.findOne({ active: true, revision: input.revision }).session(session).lean();
    if (!p || !p.verifiedAt) fail('FACTUS_PROFILE_NOT_VERIFIED', 'Comprueba primero la conexión y numeración del entorno seleccionado.');
    if (input.enabled && p.environment === 'production' && input.productionConfirmed !== true) fail('FACTUS_PRODUCTION_CONFIRMATION_REQUIRED', 'Confirma que autorizas emitir documentos fiscales reales de este negocio.', 400);
    const eligible = (id, kind) => Number.isSafeInteger(id) && p.ranges.some(r => r.id === id && r.document === kind && r.eligible);
    if (input.enabled && (!eligible(input.invoiceRangeId, '21') || !eligible(input.creditNoteRangeId, '22') || !input.branchIds.length)) fail('FACTUS_RANGE_INVALID', 'Elige rangos propios y vigentes para facturas y notas crédito.');
    if (await Branch.countDocuments({ _id: { $in: input.branchIds }, active: true, deletedAt: null }).session(session) !== input.branchIds.length) fail('FACTUS_BRANCH_INVALID');
    if (input.enabled) await Branch.updateMany({ _id: { $in: input.branchIds } }, { $set: { 'settings.allowElectronicInvoice': true } }, { session });
    result = await Profile.findOneAndUpdate({ _id: p._id, active: true }, { $set: { enabled: input.enabled,
      ...(input.enabled ? { invoiceRangeId: input.invoiceRangeId, creditNoteRangeId: input.creditNoteRangeId, branchIds: input.branchIds,
        ...(p.environment === 'production' ? { productionActivatedAt: p.productionActivatedAt || new Date(), productionActivatedBy: currentTenant().userId } : {}) } : {}) } }, { session, returnDocument: 'after' }).lean();
  }); } finally { await session.endSession(); }
  return publicProfile(result);
}
module.exports = { getProfile, saveProfile, synchronize, activate, eligibleRange, publicProfile };
