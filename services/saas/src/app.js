'use strict';

const express = require('express');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const { verifyServiceRequest, validateServiceSecret } = require('../../../shared/saas/serviceRequest.cjs');
const { TenantAccessError } = require('../../../shared/saas/tenantContext.cjs');
const { verifyAutomationRequest } = require('../../../shared/saas/automationRequest.cjs');

function createSaasApp({ registry, secret, isReady = () => true, now = Date.now }) {
  validateServiceSecret(secret);
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff'); next(); });
  app.get('/healthz', (req, res) => res.status(isReady() ? 200 : 503).json({ ok: isReady() }));
  app.use(rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use(express.json({ limit: '16kb', verify: (req, res, buffer) => { req.rawBody = buffer; } }));
  app.use('/v1/automation', (req, res, next) => {
    try {
      const authorization = req.get('authorization') || '';
      if (!authorization.startsWith('Bearer ')) throw new Error('TOKEN_REQUIRED');
      verifyAutomationRequest({ jwt, secret, token: authorization.slice(7), method: req.method,
        path: req.originalUrl, body: req.rawBody || '', now });
      if (!isReady()) return res.status(503).json({ error: 'SAAS_UNAVAILABLE' });
      next();
    } catch { res.status(401).json({ error: 'SERVICE_AUTH_REQUIRED' }); }
  });
  app.get('/v1/automation/tenants', async (req, res) => res.json(await registry.listAutomationTenants(req.query.after)));
  app.get('/v1/automation/tenants/:tenantId/permit', async (req, res) => {
    await registry.assertAutomationTenant(req.params.tenantId);
    res.json({ tenantId: req.params.tenantId, expiresAt: new Date(now() + 30_000).toISOString() });
  });
  app.use((req, res, next) => {
    try {
      const authorization = req.get('authorization') || '';
      if (!authorization.startsWith('Bearer ')) throw new Error('Token ausente.');
      req.actor = verifyServiceRequest({ jwt, secret, token: authorization.slice(7), method: req.method,
        path: req.originalUrl, body: req.rawBody || '', now });
      if (!isReady()) return res.status(503).json({ error: 'SAAS_UNAVAILABLE', message: 'El servicio de negocios no está disponible.' });
      next();
    } catch { res.status(401).json({ error: 'SERVICE_AUTH_REQUIRED', message: 'Solicitud de servicio no autorizada.' }); }
  });
  app.get('/v1/tenants', async (req, res) => res.json({ tenants: await registry.listTenants(req.actor.userId) }));
  app.post('/v1/tenants', async (req, res) => {
    const result = await registry.registerTenant(req.actor.userId, req.body);
    res.status(result.created ? 201 : 200).json(result);
  });
  app.get('/v1/tenants/:tenantId/context', async (req, res) => res.json(await registry.getTenantContext(req.actor.userId, req.params.tenantId)));
  app.get('/v1/tenants/:tenantId/customer-directory', async (req, res) => res.json(await registry.getCustomerDirectory(req.actor.userId, req.params.tenantId)));
  app.get('/v1/tenants/:tenantId/memberships', async (req, res) => res.json({ memberships: await registry.listMemberships(req.actor.userId, req.params.tenantId) }));
  app.use((req, res) => res.status(404).json({ error: 'SAAS_ROUTE_NOT_FOUND', message: 'Ruta no disponible.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof TenantAccessError) return res.status(error.status).json({ error: error.code, message: error.message });
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      return res.status(error.status).json({ error: 'INVALID_REQUEST_BODY', message: 'El contenido de la solicitud no es válido.' });
    }
    res.status(503).json({ error: 'SAAS_UNAVAILABLE', message: 'No se pudo completar la operación. Puedes reintentar.' });
  });
  return app;
}

module.exports = { createSaasApp };
