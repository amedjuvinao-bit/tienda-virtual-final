'use strict';

const express = require('express');
const Branch = require('../../models/Branch');
const State = require('../../models/TenantCatalogState');
const requirePermission = require('../../middleware/requirePermission');
const adminAccessGate = require('../../middleware/adminAccessGate');
const { runWithTenant, catalogTenancyEnabled } = require('../catalog/tenantPersistence');
const { tenantPermissions, applyTenantAdminScope } = require('../catalog/tenantAdminScope');
const { initializeCatalog } = require('../catalog/catalogInitialization');
const { customersTenancyEnabled, runWithCustomerDirectory } = require('./customerScope');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');

function createCustomersRouter({ client }) {
  if (!catalogTenancyEnabled() || !customersTenancyEnabled()) throw new Error('Clientes requiere persistencia por negocio habilitada desde el arranque.');
  const router = express.Router({ mergeParams: true });
  router.use((req, res, next) => runWithTenant(req.tenantContext, async () => {
    try {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'tenantId')) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
      const directory = await client.getCustomerDirectory(req.adminUserId, req.tenantContext.tenantId);
      const branches = await Branch.find({ active: true, deletedAt: null }).select('_id name code isMain').lean();
      req.tenantBranches = branches.map(branch => ({ branch: branch._id, branchName: branch.name, branchCode: branch.code,
        isDefault: branch.isMain === true, canSell: false, canManageInventory: false, canInvoice: false }));
      applyTenantAdminScope(req);
      runWithCustomerDirectory(directory, req.tenantBranches, next);
    } catch (error) { next(error); }
  }));
  router.get('/context', async (req, res) => res.json({ tenant: req.tenantSummary,
    catalogReady: Boolean(await State.exists({})), customersReady: true, commercialReady: false,
    profile: { id: req.adminUserId, adminRole: req.tenantContext.role, actualRole: req.tenantContext.role,
      roleRef: null, permissions: tenantPermissions(req.tenantContext), branches: req.tenantBranches, defaultBranch: req.adminDefaultBranch } }));
  router.post('/initialize', async (req, res) => {
    if (Object.keys(req.body || {}).length) throw new TenantAccessError('INVALID_CATALOG_INITIALIZATION', 'No se requieren datos adicionales.', 400);
    const result = await initializeCatalog(req.tenantSummary);
    res.status(result.created ? 201 : 200).json({ ok: true, ...result });
  });
  router.use(async (req, res, next) => {
    try {
      if (!await State.exists({})) throw new TenantAccessError('CATALOG_NOT_INITIALIZED', 'El propietario debe preparar el negocio.', 409);
      next();
    } catch (error) { next(error); }
  });
  router.get('/branches', requirePermission('branches:view'), async (req, res) => {
    const data = await Branch.find({ deletedAt: null }).select('name code active status isMain').sort({ name: 1 }).lean();
    res.json({ ok: true, data });
  });
  function mount(path, virtualPath, modulePath) {
    router.use(path, (req, res, next) => { req.tenantRoutePath = virtualPath + req.url; adminAccessGate(req, res, next); }, require(modulePath));
  }
  mount('/records', '/api/admin/customers', '../../routes/adminCustomers');
  mount('/follow-ups', '/api/admin/customer-follow-ups', '../../routes/adminCustomerFollowUps');
  router.use((req, res) => res.status(404).json({ error: 'CUSTOMER_ROUTE_NOT_FOUND', message: 'Ruta no disponible.' }));
  return router;
}
module.exports = { createCustomersRouter };
