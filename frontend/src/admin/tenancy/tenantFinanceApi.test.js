import { expect, it, vi } from 'vitest';
import { createTenantFinanceApi } from './tenantCatalogApi';
import { createAdminBillingApi } from '../billing/api/adminBillingApi';
import { createPaymentSettingsApi } from '../configuracion/api/paymentSettingsApi';
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const transport = () => ({ get: vi.fn().mockResolvedValue({ data: { data: { rows: [] } } }), put: vi.fn().mockResolvedValue({ data: { revision: 1 } }), post: vi.fn() });
it('facturación y configuración usan instancias distintas por negocio', async () => {
  const wire = transport(), a = createTenantFinanceApi(A, wire), b = createTenantFinanceApi(B, wire);
  await createAdminBillingApi(a).getBillingDocuments(); await createAdminBillingApi(b).getBillingDocuments();
  await createPaymentSettingsApi(a).savePaymentSettings({ revision: 0 });
  expect(wire.get.mock.calls.map(([url]) => url)).toEqual([`/api/saas/tenants/${A}/finance/billing/documents`, `/api/saas/tenants/${B}/finance/billing/documents`]);
  expect(wire.put.mock.calls[0][0]).toBe(`/api/saas/tenants/${A}/finance/payment-settings`);
});
it('no permite transporte global, proveedores o descargas de órdenes', async () => {
  const wire = transport(), api = createTenantFinanceApi(A, wire);
  for (const path of ['/api/payments/wompi/webhook', '/api/orders/a/pdf', '/api/site-settings', 'https://provider.test', '/api/admin/billing/../orders']) await expect(api.get(path)).rejects.toThrow();
  expect(wire.get).not.toHaveBeenCalled();
});
it('CSV conserva el negocio y no permite reemplazar la URL ni el servidor', async () => {
  const wire = transport(), api = createTenantFinanceApi(A, wire);
  await api.get('/api/admin/billing/reports/export', { responseType: 'blob', url: '/api/global', baseURL: 'https://elsewhere.test', method: 'post' });
  expect(wire.get.mock.calls[0][0]).toBe(`/api/saas/tenants/${A}/finance/billing/reports/export`);
  expect(wire.get.mock.calls[0][1]).not.toHaveProperty('baseURL');
});
it('descarta respuestas tardías y bloquea la reutilización de una instancia cerrada', async () => {
  let finish; const wire = transport(); wire.get.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const api = createTenantFinanceApi(A, wire), pending = api.get('/api/admin/billing/summary'); api.dispose();
  expect(wire.get.mock.calls[0][1].signal.aborted).toBe(true);
  finish({ data: { private: 'A' } }); await expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  await expect(api.getContext()).rejects.toMatchObject({ code: 'ERR_CANCELED' });
});
