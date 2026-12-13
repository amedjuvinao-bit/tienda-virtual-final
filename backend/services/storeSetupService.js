'use strict';

const SiteSettings = require('../models/SiteSettings');
const MailSettings = require('../models/MailSettings');
const Product = require('../models/Product');
const ProductTaxonomy = require('../models/ProductTaxonomy');
const { buildPublicProductFilter } = require('../lib/products/productPublicView');
const { validateStoreSettings, StoreSettingsError } = require('./storeSettingsService');
const { buildPaymentSettingsResponse } = require('./paymentSettingsService');
const { buildShippingRatesResponse } = require('./shippingRatesService');
const { buildReadiness: mailReadiness } = require('./mailSettingsService');
const { storefrontStatus } = require('../lib/storePublication');

const STEPS = Object.freeze(['empresa', 'apariencia', 'catalogo', 'pagos', 'envios', 'correo']);

class StoreSetupError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.code = 'STORE_SETUP_ERROR';
  }
}

function check(label, ready) { return { label, ready: ready === true }; }
function step(id, checks, testing = false) {
  return { id, checks, status: checks.every(item => item.ready) ? (testing ? 'testing' : 'complete') : 'pending' };
}

// Only booleans, counts and fixed labels leave this service. No credential,
// fiscal document, SMTP address or configuration object is returned.
function buildSetupResponse(settings, mail, catalog = {}) {
  if (settings?.theme?.contentProfile !== 'clean') return { ok: true, enabled: false };
  let companyErrors = [];
  try { validateStoreSettings(settings.store || {}); }
  catch (error) {
    if (!(error instanceof StoreSettingsError)) throw error;
    companyErrors = error.details;
  }
  const payment = buildPaymentSettingsResponse(settings);
  const shipping = buildShippingRatesResponse(settings);
  const email = mailReadiness(mail || {}, settings.store || {});
  const identityFields = new Set(['name', 'businessName', 'website']);
  const contactFields = new Set(['email', 'phone', 'whatsapp', 'supportEmail']);
  const steps = [
    step('empresa', [
      check('Nombre e identidad de la tienda', !companyErrors.some(item => identityFields.has(item.field))),
      check('Correo y teléfonos de contacto', !companyErrors.some(item => contactFields.has(item.field))),
      check('Dirección, municipio y horario de operación', !companyErrors.some(item => !identityFields.has(item.field) && !contactFields.has(item.field))),
    ]),
    step('apariencia', [check('Primera versión del diseño guardada', Number(settings.appearanceRevision) > 0)]),
    step('catalogo', [
      check('Al menos una categoría activa', Number(catalog.categories) > 0),
      check('Al menos un producto activo y visible en una categoría activa', Number(catalog.products) > 0),
    ]),
    step('pagos', [
      check('Medio de pago seleccionado y activado', payment.settings.active && Boolean(payment.settings.provider)),
      check('Datos requeridos del medio de pago completos', payment.readiness[payment.settings.provider]?.ready === true),
    ], payment.settings.provider !== 'manual' && payment.settings.mode !== 'production'),
    step('envios', [
      check('Decisión de tarifas guardada', Number(settings.shippingRatesRevision) > 0),
      check('Tarifas y ubicación de origen válidas', shipping.readiness.ready && shipping.readiness.originReady),
    ]),
    step('correo', [...email.checks.map(item => check(item.label, item.ready)), check('Envío de correos activado', email.active)]),
  ];
  const completed = steps.filter(item => item.status === 'complete').length;
  const savedStep = settings.storeSetup?.currentStep;
  return {
    ok: true, enabled: true, storefrontStatus: storefrontStatus(settings),
    currentStep: STEPS.includes(savedStep) ? savedStep : steps.find(item => item.status !== 'complete')?.id || STEPS[0],
    revision: settings.storeSetup?.revision || 0,
    completed, total: STEPS.length, configurationComplete: completed === STEPS.length,
    steps,
  };
}

function inSession(query, session) { return session ? query.session(session) : query; }

async function getStoreSetup({ Settings = SiteSettings, Mail = MailSettings, Products = Product, Taxonomy = ProductTaxonomy, session } = {}) {
  const settings = await inSession(Settings.findOne().select('store theme appearanceRevision shippingRatesRevision +storeSetup'), session).lean();
  if (settings?.theme?.contentProfile !== 'clean') return { ok: true, enabled: false };
  // Operations within the opening transaction share a session and run sequentially.
  const mail = await inSession(Mail.findOne({ key: 'main' }).select('+lastTestFingerprint +gmailConfigurationHash'), session).lean();
  const categories = await inSession(Taxonomy.find({ kind: 'category', active: true, archivedAt: null }).select('_id'), session).lean();
  const products = categories.length ? await inSession(Products.countDocuments(buildPublicProductFilter({ categoryRefs: { $in: categories.map(item => item._id) } })), session) : 0;
  return buildSetupResponse(settings, mail, { products, categories: categories.length });
}

function validateProgress(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['currentStep', 'revision'].includes(key)) ||
      !STEPS.includes(input.currentStep) || !Number.isSafeInteger(input.revision) || input.revision < 0) {
    throw new StoreSetupError('Selecciona un paso válido y recarga el asistente antes de continuar.');
  }
  return input;
}

async function saveStoreSetup(input, { Settings = SiteSettings } = {}) {
  const { currentStep, revision } = validateProgress(input);
  const revisionFilter = revision === 0
    ? { $or: [{ 'storeSetup.revision': 0 }, { 'storeSetup.revision': { $exists: false } }] }
    : { 'storeSetup.revision': revision };
  const result = await Settings.findOneAndUpdate({ 'theme.contentProfile': 'clean', ...revisionFilter }, {
    $set: { 'storeSetup.currentStep': currentStep }, $inc: { 'storeSetup.revision': 1 },
  }, { new: true, runValidators: true, timestamps: false }).select('+storeSetup').lean();
  if (!result) throw new StoreSetupError('El avance cambió en otra sesión o esta tienda no usa el asistente. Actualiza para continuar.', 409);
  return { ok: true, currentStep: result.storeSetup.currentStep, revision: result.storeSetup.revision };
}

async function openStore(input, { Settings = SiteSettings, actor, ...dependencies } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['confirmOpen', 'revision'].includes(key)) || input.confirmOpen !== true ||
      !Number.isSafeInteger(input.revision) || input.revision < 0 || !actor) {
    throw new StoreSetupError('Confirma la revisión de tu tienda antes de abrirla.');
  }
  return Settings.db.transaction(async session => {
    const state = await getStoreSetup({ Settings, ...dependencies, session });
    if (!state.enabled) throw new StoreSetupError('Esta tienda conserva su configuración habitual.', 409);
    if (state.revision !== input.revision) throw new StoreSetupError('La configuración cambió. Actualiza el avance antes de abrir la tienda.', 409);
    if (state.storefrontStatus === 'open') return state;
    if (!state.configurationComplete) throw new StoreSetupError('Completa los seis pasos y revisa los pagos en producción antes de abrir la tienda.', 422);
    const revisionFilter = input.revision === 0
      ? { $or: [{ 'storeSetup.revision': 0 }, { 'storeSetup.revision': { $exists: false } }] }
      : { 'storeSetup.revision': input.revision };
    const result = await Settings.findOneAndUpdate({ 'theme.contentProfile': 'clean', ...revisionFilter }, {
      $set: { 'storeSetup.publicationStatus': 'open', 'storeSetup.openedAt': new Date(), 'storeSetup.openedBy': String(actor).slice(0, 120) },
      $inc: { 'storeSetup.revision': 1 },
    }, { session, new: true, runValidators: true, timestamps: false }).select('+storeSetup').lean();
    if (!result) throw new StoreSetupError('La configuración cambió. Actualiza el avance antes de abrir la tienda.', 409);
    return { ...state, storefrontStatus: 'open', revision: result.storeSetup.revision };
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
}

module.exports = { STEPS, StoreSetupError, buildSetupResponse, getStoreSetup, saveStoreSetup, validateProgress, openStore };
