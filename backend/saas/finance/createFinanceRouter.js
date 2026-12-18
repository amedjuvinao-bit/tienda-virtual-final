'use strict';
const express = require('express');
const State = require('../../models/TenantCatalogState');
const { runWithTenant, catalogTenancyEnabled } = require('../catalog/tenantPersistence');
const { ordersTenancyEnabled } = require('../orders/orderScope');
const { manualPaymentsTenancyEnabled } = require('./manualPaymentScope');
const { financeTenancyEnabled } = require('./financeScope');
const { applyTenantAdminScope, tenantPermissions } = require('../catalog/tenantAdminScope');
const { initializeCatalog } = require('../catalog/catalogInitialization');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const requirePermission = require('../../middleware/requirePermission');
const adminAccessGate = require('../../middleware/adminAccessGate');
const billing = require('../../services/adminBillingService');
const { factusEnabled } = require('../factus/policy');
const reports = require('../../services/adminBillingReportService');
const { listPaymentAttempts } = require('./paymentLedger');
const { invoiceSummary, creditNoteSummary } = require('./billingPresentation');
function createFinanceRouter() {
  if (!financeTenancyEnabled() || !ordersTenancyEnabled() || !catalogTenancyEnabled()) throw new Error('Finanzas requiere Pedidos por negocio habilitado desde el arranque.');
  const router = express.Router({ mergeParams: true });
  router.use((req, res, next) => runWithTenant(req.tenantContext, () => {
    try {
      if (req.body && Object.hasOwn(req.body, 'tenantId')) throw new TenantAccessError('TENANT_SCOPE_OVERRIDE');
      applyTenantAdminScope(req); next();
    } catch (error) { next(error); }
  }));
  router.get('/context', async (req, res) => res.json({ tenant: req.tenantSummary, catalogReady: Boolean(await State.exists({})), financeReady: true,
    commercialReady: false, capabilities: { manualPaymentConfirmation: manualPaymentsTenancyEnabled(), paymentConfiguration: 'sandbox_draft', payments: 'read', billing: 'read', settlement: false, emission: false, factus: factusEnabled(), factusSandbox: factusEnabled(), factusProduction: factusEnabled(), webhooks: false },
    profile: { id: req.adminUserId, adminRole: req.tenantContext.role, actualRole: req.tenantContext.role, roleRef: null, permissions: tenantPermissions(req.tenantContext), branches: [] } }));
  router.post('/initialize', async (req, res) => {
    if (Object.keys(req.body || {}).length) throw new TenantAccessError('INVALID_CATALOG_INITIALIZATION', 'No se requieren datos adicionales.', 400);
    const result = await initializeCatalog(req.tenantSummary); res.status(result.created ? 201 : 200).json({ ok: true, ...result });
  });
  router.use(requirePermission('billing:view'));
  router.use(async (req, res, next) => {
    try { if (!await State.exists({})) throw new TenantAccessError('CATALOG_NOT_INITIALIZED', 'El propietario debe preparar el negocio.', 409); next(); }
    catch (error) { next(error); }
  });
  if (factusEnabled()) router.use('/factus', require('../factus/createFactusRouter').createFactusRouter());
  router.use('/payment-settings', (req, res, next) => {
    if (!['GET', 'PUT'].includes(req.method) || req.path !== '/') return next(new TenantAccessError('FINANCE_OPERATION_NOT_READY', 'Esta operación financiera todavía no está habilitada.', 503));
    req.tenantRoutePath = '/api/admin/payment-settings'; adminAccessGate(req, res, next);
  }, require('../../routes/adminPaymentSettings'));
  router.get('/payment-attempts', requirePermission('payments:view'), async (req, res) => res.json({ ok: true, data: await listPaymentAttempts(req.query) }));
  router.use('/billing', async (req, res, next) => {
    if (!factusEnabled()) return next();
    try {
      req.tenantFiscalProfile = await require('../factus/profiles').getProfile();
      require('../factus/readScope').withInvoiceEnvironment(req.tenantFiscalProfile.environment, next);
    } catch (error) { next(error); }
  });
  const read = (path, fn) => router.get(path, async (req, res, next) => {
    try { res.json({ ok: true, data: await fn(req.query, req) }); } catch (error) { next(error); }
  });
  read('/billing/summary', async (_, req) => {
    const data = await billing.getBillingSummary();
    if (!factusEnabled()) return data;
    const profile = req.tenantFiscalProfile;
    const range = profile.ranges?.find(row => row.id === profile.invoiceRangeId);
    return { ...data, provider: 'factus', environment: profile.environment, mode: profile.environment === 'production' ? 'production' : 'habilitacion', resolution: range ? { prefix: range.prefix, resolutionNumber: range.resolutionNumber, rangeFrom: range.from, rangeTo: range.to, currentNumber: range.current, expirationDate: range.endDate } : {}, nextNumber: range?.current || 1, rangeTo: range?.to || 0 };
  });
  read('/billing/settings', () => billing.getBillingSettingsSnapshot());
  read('/billing/documents', async query => { const data = await billing.listElectronicInvoices(query); return { ...data, rows: data.rows.map(invoiceSummary) }; });
  read('/billing/credit-notes', async query => { const data = await billing.listCreditNotes(query); return { ...data, rows: data.rows.map(creditNoteSummary) }; });
  read('/billing/pending-orders', async query => { const data = await billing.listPendingBillableOrders(query); return { ...data, rows: data.rows.map(({ billingIssue, ...row }) => ({ ...row, billingIssue: billingIssue ? { status: billingIssue.status, retryable: false } : null })) }; });
  read('/billing/reports', query => reports.buildBillingReport(query));
  router.get('/billing/reports/export', requirePermission('billing:download'), async (req, res, next) => {
    try {
      const result = await reports.prepareBillingReportCsv(req.query);
      res.set({ 'Content-Type': result.contentType, 'Content-Disposition': `attachment; filename="${result.fileName}"`, 'X-Content-Type-Options': 'nosniff', 'X-Billing-Report-Rows': String(result.totalRows) });
      await result.streamTo(res); if (!res.writableEnded && !res.destroyed) res.end();
    } catch (error) { if (res.headersSent) res.destroy(error); else next(error); }
  });
  router.use((req, res, next) => next(new TenantAccessError('FINANCE_OPERATION_NOT_READY', 'La confirmación de cobros, los proveedores y la emisión fiscal requieren completar su adaptación por negocio.', 503)));
  router.use((error, req, res, next) => {
    if (error instanceof TenantAccessError || res.headersSent) return next(error);
    const status = Number(error.status || error.statusCode);
    if (status >= 400 && status < 500) return res.status(status).json({ ok: false, error: error.code || 'FINANCE_INVALID_REQUEST', message: error.publicMessage || error.message });
    next(error);
  });
  return router;
}
module.exports = { createFinanceRouter };
