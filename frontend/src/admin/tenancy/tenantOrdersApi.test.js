import { expect, it, vi } from 'vitest';
import { createTenantOrdersApi } from './tenantCatalogApi';
import { createCartAdminApi } from '../cartAdminApi';
const tenant = '11111111-1111-4111-8111-111111111111';
const root = `/api/saas/tenants/${tenant}/orders`;
it('pedidos, carritos, sedes y geografía usan el mismo negocio', async () => {
  const transport = Object.fromEntries(['get', 'post', 'patch', 'put', 'delete'].map(method => [method, vi.fn().mockResolvedValue({ data: {} })]));
  const client = createTenantOrdersApi(tenant, transport), carts = createCartAdminApi(client);
  await client.get('/api/orders/admin', { params: { q: 'pedido' } });
  await client.post('/api/orders/admin/manual', { requestId: 'propio' });
  await client.get('/api/admin/branches'); await client.get('/api/geo/regions');
  await carts.detail('sesion'); await carts.updateItems('sesion', 'version', []); await carts.export({}, ['sesion']);
  await client.expireReservations();
  expect(transport.get.mock.calls[0][0]).toBe(`${root}/records/admin`);
  expect(transport.patch.mock.calls[0][0]).toBe(`${root}/carts/sesion/items`);
  expect(transport.patch.mock.calls[0][2].headers['If-Match-Updated-At']).toBe('version');
  for (const method of ['get', 'post', 'patch']) expect(transport[method].mock.calls.every(([url]) => url.startsWith(root))).toBe(true);
  client.dispose();
});
it('no utiliza las rutas globales de pagos o facturación ni acepta salir del contexto', async () => {
  const transport = { get: vi.fn() }, client = createTenantOrdersApi(tenant, transport);
  for (const path of ['/api/billing/settings', '/api/payments', '/api/orders/../admin/users', '/api/orders/%2e%2e/config']) {
    await expect(client.get(path)).rejects.toThrow();
  }
  expect(transport.get).not.toHaveBeenCalled(); client.dispose();
});
it('cambiar de negocio aborta y descarta la respuesta anterior', async () => {
  let resolve;
  const transport = { get: vi.fn(() => new Promise(done => { resolve = done; })) };
  const client = createTenantOrdersApi(tenant, transport), carts = createCartAdminApi(client);
  const pending = carts.list({}); const rejected = expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  client.dispose(); resolve({ data: { data: [{ userName: 'Anterior' }] } }); await rejected;
  expect(transport.get.mock.calls[0][1].signal.aborted).toBe(true);
});
it('las opciones de transporte no sustituyen el origen ni el negocio autorizado', async () => {
  const transport = { get: vi.fn().mockResolvedValue({ data: {} }) }, client = createTenantOrdersApi(tenant, transport);
  await client.get('/api/orders/admin', { baseURL: 'https://other.example', url: '/api/orders', method: 'post' });
  expect(transport.get.mock.calls[0][0]).toBe(`${root}/records/admin`);
  expect(transport.get.mock.calls[0][1]).not.toHaveProperty('baseURL');
  expect(transport.get.mock.calls[0][1]).not.toHaveProperty('url'); client.dispose();
});
