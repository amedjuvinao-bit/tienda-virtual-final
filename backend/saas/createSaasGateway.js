'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { readSaasGatewayConfig } = require('./config');
const { createSaasClient } = require('./saasClient');
const { createRequireTenant, requireDatabaseIdentity } = require('./requireTenant');
const { TenantAccessError } = require('../../shared/saas/tenantContext.cjs');

// Only identity operations can use the existing global authentication runtime.
// Commercial routes, uploads, webhooks and global admin screens must remain
// unavailable in SaaS mode until each module has tenant-aware persistence.
const IDENTITY_ROUTES = new Set([
  'POST /api/admin/auth/login', 'POST /api/admin/auth/2fa/verify', 'POST /api/admin/auth/2fa/cancel',
  'GET /api/admin/auth/2fa/status', 'POST /api/admin/auth/2fa/setup', 'POST /api/admin/auth/2fa/confirm',
  'POST /api/admin/auth/2fa/reconfigure', 'POST /api/admin/auth/2fa/reconfigure/confirm',
  'POST /api/admin/auth/2fa/recovery-codes', 'POST /api/admin/auth/2fa/disable',
  'POST /api/admin/auth/change-password-required', 'POST /api/admin/auth/refresh',
  'POST /api/admin/auth/logout', 'POST /api/admin/auth/logout-all', 'GET /api/admin/auth/verify',
]);

function createSaasGateway({ config = readSaasGatewayConfig(), authenticate, client } = {}) {
  const router = express.Router();
  if (!config.enabled) {
    router.use((req, res) => res.status(404).json({ error: 'SAAS_DISABLED', message: 'La plataforma de negocios no está habilitada.' }));
    return { enabled: false, router, boundary: (req, res, next) => next() };
  }
  const saasClient = client || createSaasClient(config);
  router.use(rateLimit({ windowMs: 60_000, limit: config.catalogEnabled ? 300 : 60, standardHeaders: 'draft-8', legacyHeaders: false }));
  router.use(authenticate || require('../middleware/requireAdmin'));
  router.use((req, res, next) => { try { requireDatabaseIdentity(req); next(); } catch (error) { next(error); } });
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/tenants', async (req, res) => res.json(await saasClient.listTenants(req.adminUserId)));
  router.post('/tenants', async (req, res) => {
    const result = await saasClient.registerTenant(req.adminUserId, req.body);
    res.status(result.created ? 201 : 200).json(result);
  });
  router.get('/tenants/:tenantId/context', createRequireTenant(saasClient), (req, res) => res.json({
    tenant: req.tenantSummary,
    membership: { id: req.tenantContext.membershipId, userId: req.tenantContext.userId, role: req.tenantContext.role },
    commercialReady: false,
  }));
  router.get('/tenants/:tenantId/memberships', async (req, res) => res.json(await saasClient.listMemberships(req.adminUserId, req.params.tenantId)));
  if (config.catalogEnabled) {
    router.use('/tenants/:tenantId/catalog', createRequireTenant(saasClient), require('./catalog/createCatalogRouter').createCatalogRouter());
  }
  if (config.customersEnabled) {
    router.use('/tenants/:tenantId/customers', createRequireTenant(saasClient), require('./customers/createCustomersRouter').createCustomersRouter({ client: saasClient }));
  }
  if (config.ordersEnabled) {
    router.use('/tenants/:tenantId/orders', createRequireTenant(saasClient), require('./orders/createOrdersRouter').createOrdersRouter());
  }
  if (config.financeEnabled) {
    router.use('/tenants/:tenantId/finance', createRequireTenant(saasClient), require('./finance/createFinanceRouter').createFinanceRouter());
  }
  router.use((req, res) => res.status(404).json({ error: 'SAAS_ROUTE_NOT_FOUND', message: 'Ruta no disponible.' }));
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof TenantAccessError) return res.status(error.status).json({ error: error.code, message: error.message });
    res.status(503).json({ error: 'SAAS_UNAVAILABLE', message: 'No se pudo completar la operación.' });
  });

  function boundary(req, res, next) {
    if (req.method === 'OPTIONS') return next();
    const pathname = req.path;
    if (pathname === '/api/saas' || pathname.startsWith('/api/saas/') || IDENTITY_ROUTES.has(`${req.method} ${pathname}`)) return next();
    res.status(503).json({ error: 'TENANT_MODULE_NOT_READY', message: 'Este módulo está pendiente de adaptación por negocio.' });
  }
  return { enabled: true, catalogEnabled: Boolean(config.catalogEnabled), router, boundary };
}

module.exports = { createSaasGateway };
