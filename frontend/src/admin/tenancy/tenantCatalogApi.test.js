import { describe, it, expect, vi } from 'vitest';
import { createTenantCatalogApi } from './tenantCatalogApi';
const tenant = '11111111-1111-4111-8111-111111111111';

describe('cliente de Productos e inventario por negocio', () => {
  it('envía las operaciones al negocio elegido y nunca retorna a rutas globales', async () => {
    const transport = Object.fromEntries(['get', 'post', 'put', 'delete', 'patch'].map(method => [method, vi.fn().mockResolvedValue({ data: {} })]));
    const api = createTenantCatalogApi(tenant, transport);
    await api.get('/api/products/admin/list', { params: { page: 2 } });
    await api.post('/api/admin/inventory/movements', { quantity: 3 });
    expect(transport.get.mock.calls[0][0]).toBe(`/api/saas/tenants/${tenant}/catalog/products/admin/list`);
    expect(transport.post.mock.calls[0][0]).toBe(`/api/saas/tenants/${tenant}/catalog/inventory/movements`);
    expect(transport.post.mock.calls[0][1]).toEqual({ quantity: 3 });
    await expect(api.get('/api/admin/users')).rejects.toThrow('todavía no está disponible');
    await expect(api.get('/api/products/../admin/users')).rejects.toThrow('ruta');
    await expect(api.get('https://external.example/api/products')).rejects.toThrow('todavía no está disponible');
    expect(transport.get).toHaveBeenCalledTimes(1); api.dispose();
  });
  it('un identificador ausente o inválido no crea un cliente global', () => {
    for (const id of ['', null, undefined, 'otro-negocio']) expect(() => createTenantCatalogApi(id, {})).toThrow('negocio válido');
  });
  it('descarta respuestas tardías después de cambiar o abandonar el negocio', async () => {
    let resolve;
    const transport = { get: vi.fn(() => new Promise(done => { resolve = done; })) };
    const api = createTenantCatalogApi(tenant, transport);
    const response = api.get('/api/products/admin/list');
    const rejected = expect(response).rejects.toMatchObject({ code: 'ERR_CANCELED' });
    api.dispose(); resolve({ data: { products: [{ title: 'Información anterior' }] } });
    await rejected;
    expect(transport.get.mock.calls[0][1].signal.aborted).toBe(true);
    await expect(api.get('/api/products')).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  });
  it('carga imágenes mediante el servidor del negocio sin credenciales en el navegador', async () => {
    const transport = { post: vi.fn().mockResolvedValue({ data: { url: 'https://images.example/product.jpg' } }) };
    const api = createTenantCatalogApi(tenant, transport);
    expect(await api.upload(new File(['image'], 'product.png', { type: 'image/png' }))).toBe('https://images.example/product.jpg');
    expect(transport.post.mock.calls[0][0]).toBe(`/api/saas/tenants/${tenant}/catalog/uploads`);
    expect(transport.post.mock.calls[0][1]).toBeInstanceOf(FormData);
    expect([...transport.post.mock.calls[0][1].keys()]).toEqual(['image']); api.dispose();
  });
});
