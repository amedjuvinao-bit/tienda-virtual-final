'use strict';

const { validateServiceSecret } = require('../../shared/saas/serviceRequest.cjs');

function readSaasGatewayConfig(environment = process.env) {
  const factusFlag = String(environment.SAAS_FACTUS_ENABLED || 'false').trim();
  if (!['true', 'false'].includes(factusFlag) || (factusFlag === 'true' && String(environment.SAAS_AUTOMATION_ENABLED || 'false').trim() !== 'true')) throw new Error('SAAS_FACTUS_ENABLED requiere SAAS_AUTOMATION_ENABLED=true.');
  const automationFlag = String(environment.SAAS_AUTOMATION_ENABLED || 'false').trim();
  if (!['true', 'false'].includes(automationFlag) || (automationFlag === 'true' && String(environment.SAAS_MANUAL_PAYMENTS_ENABLED || 'false').trim() !== 'true')) throw new Error('SAAS_AUTOMATION_ENABLED requiere SAAS_MANUAL_PAYMENTS_ENABLED=true.');
  const flag = String(environment.SAAS_ENABLED || 'false').trim();
  const catalogFlag = String(environment.SAAS_CATALOG_ENABLED || 'false').trim();
  const customersFlag = String(environment.SAAS_CUSTOMERS_ENABLED || 'false').trim();
  const manualPaymentsFlag = String(environment.SAAS_MANUAL_PAYMENTS_ENABLED || 'false').trim();
  if (!['true', 'false'].includes(manualPaymentsFlag) || (manualPaymentsFlag === 'true' && String(environment.SAAS_FINANCE_ENABLED || 'false').trim() !== 'true')) throw new Error('SAAS_MANUAL_PAYMENTS_ENABLED requiere SAAS_FINANCE_ENABLED=true.');
  const financeFlag = String(environment.SAAS_FINANCE_ENABLED || 'false').trim();
  if (!['true', 'false'].includes(financeFlag) || (financeFlag === 'true' && String(environment.SAAS_ORDERS_ENABLED || 'false').trim() !== 'true')) throw new Error('SAAS_FINANCE_ENABLED requiere SAAS_ORDERS_ENABLED=true.');
  const ordersFlag = String(environment.SAAS_ORDERS_ENABLED || 'false').trim();
  if (!['true', 'false'].includes(ordersFlag) || (ordersFlag === 'true' && customersFlag !== 'true')) throw new Error('SAAS_ORDERS_ENABLED requiere SAAS_CUSTOMERS_ENABLED=true.');
  if (!['true', 'false'].includes(customersFlag) || (customersFlag === 'true' && catalogFlag !== 'true')) throw new Error('SAAS_CUSTOMERS_ENABLED requiere SAAS_CATALOG_ENABLED=true.');
  if (!['true', 'false'].includes(catalogFlag) || (catalogFlag === 'true' && flag !== 'true')) throw new Error('SAAS_CATALOG_ENABLED requiere SAAS_ENABLED=true.');
  if (!['true', 'false'].includes(flag)) throw new Error('SAAS_ENABLED debe ser true o false.');
  if (flag === 'false') return Object.freeze({ enabled: false });
  let serviceUrl;
  try { serviceUrl = new URL(environment.SAAS_SERVICE_URL); }
  catch { throw new Error('SAAS_SERVICE_URL debe ser una URL absoluta.'); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(serviceUrl.hostname);
  const localTest = environment.NODE_ENV !== 'production' && loopback && serviceUrl.protocol === 'http:';
  if ((serviceUrl.protocol !== 'https:' && !localTest) || serviceUrl.username || serviceUrl.password ||
      serviceUrl.search || serviceUrl.hash || serviceUrl.pathname !== '/') {
    throw new Error('SAAS_SERVICE_URL debe usar HTTPS y no incluir credenciales ni una ruta. HTTP solo se permite en desarrollo local.');
  }
  validateServiceSecret(environment.SAAS_SERVICE_SECRET);
  if (environment.SAAS_SERVICE_SECRET === environment.JWT_SECRET) throw new Error('SAAS_SERVICE_SECRET debe ser diferente de JWT_SECRET.');
  return Object.freeze({ enabled: true, factusEnabled: factusFlag === 'true', automationEnabled: automationFlag === 'true', catalogEnabled: catalogFlag === 'true', customersEnabled: customersFlag === 'true', ordersEnabled: ordersFlag === 'true', financeEnabled: financeFlag === 'true', manualPaymentsEnabled: manualPaymentsFlag === 'true', serviceUrl: serviceUrl.origin, secret: environment.SAAS_SERVICE_SECRET });
}

module.exports = { readSaasGatewayConfig };
