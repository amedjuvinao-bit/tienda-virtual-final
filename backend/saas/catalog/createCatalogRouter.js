'use strict';

const express = require('express');
const Branch = require('../../models/Branch');
const State = require('../../models/TenantCatalogState');
const requirePermission = require('../../middleware/requirePermission');
const adminAccessGate = require('../../middleware/adminAccessGate');
const { runWithTenant, catalogTenancyEnabled } = require('./tenantPersistence');
const { tenantPermissions, applyTenantAdminScope } = require('./tenantAdminScope');
const { initializeCatalog } = require('./catalogInitialization');
const { buildMainBranch } = require('../../services/installation/defaults');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');

function createCatalogRouter() {
  if (!catalogTenancyEnabled()) throw new Error('El catálogo requiere persistencia por negocio habilitada desde el arranque.');
  const router = express.Router({ mergeParams: true });
  router.use((req, res, next) => runWithTenant(req.tenantContext, () => {
    Promise.resolve().then(async () => {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'tenantId')) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
      const branches = await Branch.find({ active: true, deletedAt: null }).select('_id name code isMain').lean();
      req.tenantBranches = branches.map(branch => ({ branch: branch._id, branchName: branch.name, branchCode: branch.code,
        isDefault: branch.isMain === true, canSell: false, canManageInventory: req.tenantContext.role !== 'member', canInvoice: false }));
      applyTenantAdminScope(req);
      next();
    }).catch(next);
  }));
  router.get('/context', async (req, res) => res.json({ tenant: req.tenantSummary,
    catalogReady: Boolean(await State.exists({})), commercialReady: false,
    profile: { id: req.adminUserId, adminRole: req.tenantContext.role, actualRole: req.tenantContext.role,
      roleRef: null, permissions: tenantPermissions(req.tenantContext), branches: req.tenantBranches, defaultBranch: req.adminDefaultBranch } }));
  router.post('/initialize', async (req, res) => {
    if (Object.keys(req.body || {}).length) throw new TenantAccessError('INVALID_CATALOG_INITIALIZATION', 'No se requieren datos adicionales.', 400);
    const result = await initializeCatalog(req.tenantSummary);
    res.status(result.created ? 201 : 200).json({ ok: true, ...result });
  });
  router.use(async (req, res, next) => {
    try {
      if (!await State.exists({})) throw new TenantAccessError('CATALOG_NOT_INITIALIZED', 'El propietario debe preparar el catálogo del negocio.', 409);
      next();
    } catch (error) { next(error); }
  });
  router.get('/branches', requirePermission('branches:view'), async (req, res) => {
    const data = await Branch.find({ deletedAt: null }).select('name code type active status isMain').sort({ name: 1 }).limit(100).lean();
    res.json({ ok: true, data, pagination: { page: 1, limit: 100, total: data.length, totalPages: 1 } });
  });
  router.post('/branches', requirePermission('branches:create'), async (req, res) => {
    const input = req.body || {};
    if (Object.keys(input).some(key => !['name', 'code', 'type'].includes(key))) throw new TenantAccessError('INVALID_CATALOG_BRANCH', 'Revisa los datos de la sede.', 400);
    const branch = await Branch.create({ ...buildMainBranch(), name: input.name, code: input.code, type: input.type || 'warehouse',
      isMain: false, isDefaultForOnlineOrders: false });
    res.status(201).json({ ok: true, data: { _id: branch._id, name: branch.name, code: branch.code, type: branch.type, active: branch.active } });
  });
  router.use('/inventory', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/movements' && ['order', 'orderNumber', 'sourceModel', 'sourceId'].some(key => req.body?.[key])) {
      return next(new TenantAccessError('INVALID_INVENTORY_REFERENCE', 'Registra este movimiento sin vincular un pedido o un documento externo.', 400));
    }
    next();
  });
  function mount(path, virtualPath, modulePath) {
    router.use(path, (req, res, next) => { req.tenantRoutePath = virtualPath + req.url; adminAccessGate(req, res, next); }, require(modulePath));
  }
  mount('/products', '/api/products', '../../routes/productRoutes');
  mount('/inventory', '/api/admin/inventory', '../../routes/adminInventory');
  mount('/variants', '/api/admin/product-variants', '../../routes/adminProductVariants');
  mount('/uploads', '/api/uploads', '../../routes/uploadRoutes');
  router.use('/geo', (req, res, next) => req.method === 'GET' ? next() : res.sendStatus(405), require('../../routes/geo'));
  router.use((req, res) => res.status(404).json({ error: 'CATALOG_ROUTE_NOT_FOUND', message: 'Ruta no disponible.' }));
  return router;
}
module.exports = { createCatalogRouter };
