import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../../lib/api';
import ProductosAdmin from '../ProductosAdmin';
import InventoryAdmin from '../InventoryAdmin';
import FormularioProducto from '../FormularioProducto';
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ adminUser: { id: 'identity', role: 'owner', adminRole: 'owner', permissions: ['*'] } }) }));
vi.mock('react-toastify', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const tenantId = '11111111-1111-4111-8111-111111111111';
const root = `/api/saas/tenants/${tenantId}/catalog`;
const productId = '6a6bcb06c53f1f9391483ee9';
const product = { _id: productId, title: 'Producto del negocio A', sku: 'SKU-A', category: 'General', price: 25000, stock: 3, productType: 'physical', variants: [], trackInventory: true, active: true };
beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockImplementation(async url => {
    if (url === `${root}/context`) return { data: { tenant: { id: tenantId, name: 'Negocio A' }, catalogReady: true,
      profile: { adminRole: 'member', permissions: ['products:view', 'inventory:view', 'branches:view'], branches: [] } } };
    if (url === `${root}/products/admin/${productId}`) return { data: product };
    if (url === `${root}/products/admin/list`) return { data: { products: [product], pagination: { page: 1, limit: 20, total: 1, pages: 1 }, summary: {}, filters: {} } };
    if (url === `${root}/products/admin/taxonomy`) return { data: { categories: [], collections: [], legacyCategories: [] } };
    if (url.startsWith(`${root}/inventory/`) || url === `${root}/branches`) return { data: { data: [], totalPages: 1, summary: {} } };
    if (url === `${root}/geo/countries`) return { data: [] };
    throw new Error(`Solicitud inesperada: ${url}`);
  });
});
afterEach(cleanup);
function expectOnlyScopedReads() {
  expect(api.get.mock.calls.length).toBeGreaterThan(1);
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`${root}/`))).toBe(true);
  expect(api.post).not.toHaveBeenCalled(); expect(api.put).not.toHaveBeenCalled();
}
it('el listado real muestra el catálogo seleccionado y restringe la edición al miembro', async () => {
  render(<MemoryRouter><ProductosAdmin tenantId={tenantId} /></MemoryRouter>);
  expect(await screen.findByText(product.title)).toBeInTheDocument(); expectOnlyScopedReads();
  expect(screen.queryByRole('link', { name: /editar/i })).not.toBeInTheDocument();
});
it('inventario carga únicamente sus datos y bloquea los ajustes del miembro', async () => {
  render(<MemoryRouter><InventoryAdmin tenantId={tenantId} /></MemoryRouter>);
  const navigation = await screen.findByRole('navigation', { name: 'Secciones de inventario' });
  fireEvent.click(within(navigation).getByRole('button', { name: /^Existencias/i }));
  expect(screen.getByRole('heading', { name: 'Existencias' })).toBeInTheDocument();
  await waitFor(() => expect(api.get.mock.calls.some(([url]) => url === `${root}/inventory/stock`)).toBe(true));
  expectOnlyScopedReads(); expect(screen.getByRole('button', { name: 'Nuevo movimiento' })).toBeDisabled();
});
it('el formulario consulta el producto propio y bloquea guardar con rol de consulta', async () => {
  render(<MemoryRouter initialEntries={[`/edit/${productId}`]}><Routes><Route path="/edit/:id" element={<FormularioProducto tenantId={tenantId} />} /></Routes></MemoryRouter>);
  expect(await screen.findByDisplayValue(product.title)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: /Revisión/i }));
  expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled(); expectOnlyScopedReads();
});
