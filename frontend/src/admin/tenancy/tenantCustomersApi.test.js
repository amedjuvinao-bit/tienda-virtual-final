import { expect, it, vi } from 'vitest';
import { createTenantCustomersApi } from './tenantCatalogApi';
import { createAdminCustomersApi } from '../api/adminCustomersApi';
import { createAdminSubscriptionsApi } from '../api/adminSubscriptionsApi';
const tenant = '11111111-1111-4111-8111-111111111111';
const root = `/api/saas/tenants/${tenant}/customers`;

it('todos los servicios de clientes y seguimientos usan el negocio seleccionado', async () => {
  const transport = Object.fromEntries(['get', 'post', 'put', 'delete'].map(method => [method, vi.fn().mockResolvedValue({ data: { ok: true } })]));
  const client = createTenantCustomersApi(tenant, transport), api = createAdminCustomersApi(client);
  await api.getAdminCustomers({ q: 'cliente' });
  await api.createAdminCustomer({ fullName: 'Cliente propio', email: 'CLIENTE@EXAMPLE.TEST' });
  await api.createAdminCustomerFollowUp('cliente', { note: 'Seguimiento' });
  await api.getAdminCustomerSavedSegments();
  await api.getAdminCustomer360('cliente');
  for (const method of ['get', 'post']) expect(transport[method].mock.calls.every(([url]) => url.startsWith(root))).toBe(true);
  expect(transport.post.mock.calls[0][1].email).toBe('cliente@example.test');
  expect(transport.post.mock.calls[1][0]).toBe(`${root}/follow-ups/cliente`);
  await expect(client.get('/api/orders')).rejects.toThrow('todavía no está disponible');
  await expect(client.get('/api/products')).rejects.toThrow('todavía no está disponible');
  client.dispose();
});
it('suscripciones y su evidencia usan la misma selección de negocio', async () => {
  const transport = { get: vi.fn().mockResolvedValue({ data: { subscribers: [] } }) };
  const client = createTenantCustomersApi(tenant, transport), api = createAdminSubscriptionsApi(client);
  await api.getAdminSubscriptions({ q: 'compartido@example.test' }); await api.getAdminSubscription('suscriptor');
  expect(transport.get.mock.calls.every(([url]) => url.startsWith(`${root}/records/subscriptions`))).toBe(true);
  client.dispose();
});
it('cambiar de negocio cancela y descarta una respuesta de clientes anterior', async () => {
  let resolve;
  const transport = { get: vi.fn(() => new Promise(done => { resolve = done; })) };
  const client = createTenantCustomersApi(tenant, transport);
  const pending = client.get('/api/admin/customers');
  const rejected = expect(pending).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  client.dispose(); resolve({ data: { customers: [{ fullName: 'Cliente anterior' }] } }); await rejected;
  expect(transport.get.mock.calls[0][1].signal.aborted).toBe(true);
});
it('un negocio inválido o una ruta que sale del contexto no utiliza el transporte global', async () => {
  const transport = { get: vi.fn() };
  expect(() => createTenantCustomersApi('', transport)).toThrow('negocio válido');
  const client = createTenantCustomersApi(tenant, transport);
  await expect(client.get('/api/admin/customers/../users')).rejects.toThrow('ruta');
  await expect(client.get('https://external.example/api/admin/customers')).rejects.toThrow('todavía no está disponible');
  expect(transport.get).not.toHaveBeenCalled(); client.dispose();
});
