import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import api from '../../lib/api';
import Customers from '../customers/AdminCustomersPageTabbed';
import { TenantCustomersProvider } from './TenantCatalogProvider';
import useAdminPermissions from '../security/useAdminPermissions';
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ adminUser: { role: 'owner', adminRole: 'owner', permissions: ['*'] } }) }));
const tenantA = '11111111-1111-4111-8111-111111111111', tenantB = '22222222-2222-4222-8222-222222222222';
let role;
beforeEach(() => {
  vi.resetAllMocks(); role = 'member';
  api.get.mockImplementation(async url => {
    const id = url.includes(tenantA) ? tenantA : tenantB;
    if (url.endsWith('/context')) return { data: { tenant: { id, name: id === tenantA ? 'Negocio A' : 'Negocio B' }, catalogReady: true, customersReady: true,
      profile: { adminRole: role, actualRole: role, permissions: ['customers:view', ...(role === 'owner' ? ['customers:create', 'customers:update'] : [])] } } };
    if (url.includes('/records/segments/saved')) return { data: { segments: [] } };
    if (url.includes('/records?')) return { data: { customers: [{ id: 'cliente', customerCode: 'CLI-1', fullName: id === tenantA ? 'Cliente del negocio A' : 'Cliente del negocio B', source: 'admin', status: 'active', stats: {} }], total: 1, page: 1, pages: 1 } };
    throw new Error(`Solicitud inesperada: ${url}`);
  });
});
afterEach(cleanup);
it('la pantalla real consulta el negocio y bloquea crear para el miembro', async () => {
  render(<Customers tenantId={tenantA} />);
  await screen.findByText('Cliente del negocio A');
  expect(screen.getByRole('button', { name: /Nuevo cliente/i })).toBeDisabled();
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${tenantA}/customers/`))).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
});
it('cambiar de negocio desmonta la pantalla y limpia su búsqueda', async () => {
  const view = render(<Customers tenantId={tenantA} />); await screen.findByText('Cliente del negocio A');
  fireEvent.change(screen.getByPlaceholderText('Buscar por nombre, celular, correo o documento'), { target: { value: 'Búsqueda privada A' } });
  view.rerender(<Customers tenantId={tenantB} />); await screen.findByText('Cliente del negocio B');
  expect(screen.getByPlaceholderText('Buscar por nombre, celular, correo o documento')).toHaveValue('');
  expect(screen.queryByText('Cliente del negocio A')).not.toBeInTheDocument();
});
it('ser propietario no muestra como permitidos los módulos todavía sin adaptar', async () => {
  role = 'owner';
  function Probe() { const { can } = useAdminPermissions(); return <><button disabled={!can('customers:create')}>Crear</button><button disabled={!can('orders:view')}>Pedidos</button></>; }
  render(<TenantCustomersProvider tenantId={tenantA}><Probe /></TenantCustomersProvider>);
  expect(await screen.findByRole('button', { name: 'Crear' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Pedidos' })).toBeDisabled();
});
