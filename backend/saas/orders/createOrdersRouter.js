'use strict';

const express = require('express');
const Branch = require('../../models/Branch');
const State = require('../../models/TenantCatalogState');
const requirePermission = require('../../middleware/requirePermission');
const adminAccessGate = require('../../middleware/adminAccessGate');
const { runWithTenant, catalogTenancyEnabled } = require('../catalog/tenantPersistence');
const { customersTenancyEnabled } = require('../customers/customerScope');
const { manualPaymentsTenancyEnabled } = require('../finance/manualPaymentScope');
const { ordersTenancyEnabled } = require('./orderScope');
const { tenantPermissions, applyTenantAdminScope } = require('../catalog/tenantAdminScope');
const { initializeCatalog } = require('../catalog/catalogInitialization');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');

const { automationEnabled } = require('../automation/config');
const ID = '[a-fA-F0-9]{24}';
const ORDER_ROUTES = [
  ['GET', /^\/admin$/], ['GET', /^\/admin\/operational-alerts$/],
  ['GET', /^\/admin\/manual\/(?:branches|products)$/],
  ['POST', /^\/admin\/manual(?:\/quote)?$/], ['POST', /^\/admin\/(?:bulk|export)$/],
  ['GET', new RegExp(`^/${ID}(?:/(?:notes|timeline))?$`)],
  ['POST', new RegExp(`^/${ID}/notes$`)],
  ['PATCH', new RegExp(`^/${ID}/(?:status|printed|archived|customer-data)$`)],
  ['PUT', new RegExp(`^/${ID}/tags$`)],
  ['PATCH', new RegExp(`^/${ID}/notes/${ID}$`)], ['DELETE', new RegExp(`^/${ID}/notes/${ID}$`)],
];
if (manualPaymentsTenancyEnabled()) ORDER_ROUTES.push(['POST', new RegExp(`^/${ID}/payments/manual-confirmation$`)]);
const CART_ROUTES = [
  ['GET', /^\/(?:summary|export)?$/], ['POST', /^\/(?:export|follow-ups)$/],
  ['GET', /^\/[^/]+$/], ['DELETE', /^\/[^/]+$/],
  ['PATCH', /^\/[^/]+\/items$/], ['PUT', /^\/[^/]+(?:\/tags)?$/], ['POST', /^\/[^/]+\/notes$/],
];
function operationGate(routes, virtualPath) {
  return (req, res, next) => {
    if (!routes.some(([method, pattern]) => method === req.method && pattern.test(req.path))) {
      return next(new TenantAccessError('ORDER_OPERATION_NOT_READY', 'Esta función todavía no está habilitada para este negocio.', 503));
    }
    if (req.method === 'POST' && /^\/admin\/manual(?:\/quote)?$/.test(req.path) &&
        Object.keys(req.body || {}).some(key => !['branchId', 'customer', 'billing', 'items', 'requestId'].includes(key))) {
      return next(new TenantAccessError('MANUAL_ORDER_FIELDS_UNAVAILABLE', 'Este formulario solo registra el pedido pendiente de pago.', 400));
    }
    if (req.method === 'POST' && /\/payments\/manual-confirmation$/.test(req.path) && Object.keys(req.body || {}).some(key => !['method', 'reference', 'amount', 'currency', 'reason'].includes(key))) return next(new TenantAccessError('INVALID_MANUAL_PAYMENT_FIELDS', 'Envía únicamente los datos del comprobante y el monto exacto del pedido.', 400));
    req.tenantRoutePath = virtualPath + req.url;
    adminAccessGate(req, res, next);
  };
}
function createOrdersRouter() {
  if (!ordersTenancyEnabled() || !catalogTenancyEnabled() || !customersTenancyEnabled()) throw new Error('Pedidos requiere Catálogo y Clientes por negocio habilitados desde el arranque.');
  const router = express.Router({ mergeParams: true });
  router.use((req, res, next) => runWithTenant(req.tenantContext, async () => {
    try {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'tenantId')) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
      const branches = await Branch.find({ active: true, deletedAt: null }).select('_id name code isMain settings').lean();
      req.tenantBranches = branches.map(branch => ({ branch: branch._id, branchName: branch.name, branchCode: branch.code,
        isDefault: branch.isMain === true, canSell: branch.settings?.allowManualOrders === true,
        canManageInventory: branch.settings?.allowInventoryMovements === true && req.tenantContext.role !== 'member', canInvoice: false }));
      applyTenantAdminScope(req);
      next();
    } catch (error) { next(error); }
  }));
  router.get('/context', async (req, res) => res.json({ tenant: req.tenantSummary,
    catalogReady: Boolean(await State.exists({})), ordersReady: true, commercialReady: false,
    capabilities: { manualPayments: manualPaymentsTenancyEnabled(), postPaymentAutomation: false, durableAutomation: automationEnabled(), factus: require('../factus/policy').factusEnabled(), factusSandbox: require('../factus/policy').factusEnabled() },
    profile: { id: req.adminUserId, adminRole: req.tenantContext.role, actualRole: req.tenantContext.role,
      roleRef: null, permissions: tenantPermissions(req.tenantContext), branches: req.tenantBranches, defaultBranch: req.adminDefaultBranch } }));
  router.post('/initialize', async (req, res) => {
    if (Object.keys(req.body || {}).length) throw new TenantAccessError('INVALID_CATALOG_INITIALIZATION', 'No se requieren datos adicionales.', 400);
    const result = await initializeCatalog(req.tenantSummary);
    res.status(result.created ? 201 : 200).json({ ok: true, ...result });
  });
  router.use(requirePermission('orders:view'));
  router.use(async (req, res, next) => {
    try {
      if (!await State.exists({})) throw new TenantAccessError('CATALOG_NOT_INITIALIZED', 'El propietario debe preparar el negocio.', 409);
      next();
    } catch (error) { next(error); }
  });
  router.get('/branches', async (req, res) => {
    const data = await Branch.find({ deletedAt: null }).select('name code active status isMain').sort({ name: 1 }).lean();
    res.json({ ok: true, data });
  });
  // An explicit scoped maintenance action; global workers stay disabled in SaaS.
  router.post('/reservations/expire', requirePermission('orders:status'), adminAccessGate, async (req, res) => {
    if (Object.keys(req.body || {}).length) throw new TenantAccessError('INVALID_RESERVATION_EXPIRATION', 'No se requieren datos adicionales.', 400);
    const result = await require('../../services/inventoryReservationService').expireInventoryReservations();
    res.json({ ok: true, expired: result.count });
  });
  if (automationEnabled()) router.use('/automation', require('../automation/createAutomationRouter').createAutomationRouter());
  router.use('/records', operationGate(ORDER_ROUTES, '/api/orders'), require('../../routes/orders'));
  router.use('/carts', operationGate(CART_ROUTES, '/api/cart/admin'), require('../../routes/cartAdminRoutes'));
  router.use('/geo', (req, res, next) => req.method === 'GET' ? next() : res.sendStatus(405), require('../../routes/geo'));
  router.use((req, res) => res.status(404).json({ error: 'ORDER_ROUTE_NOT_FOUND', message: 'Ruta no disponible.' }));
  return router;
}
module.exports = { createOrdersRouter };
