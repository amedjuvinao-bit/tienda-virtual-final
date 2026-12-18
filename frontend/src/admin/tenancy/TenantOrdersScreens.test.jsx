import React, { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from '../../lib/api';
import Orders from '../OrdersAdmin';
import Carts from '../CarritosAdmin';
import OrderDetailModal from '../orders/components/OrderDetailModal';
import { TenantOrdersProvider } from './TenantCatalogProvider';
import { useOrdersApi } from './useOrdersApi';
import useOrdersAdminQuery, { clearOrdersAdminQueryInflight } from '../orders/hooks/useOrdersAdminQuery';
const authState = vi.hoisted(() => ({ id: 'owner-a' }));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: true, adminToken: 'cookie-session', authLoading: false,
  adminUser: { id: authState.id, role: 'owner', adminRole: 'owner', permissions: ['*'] } }) }));
const tenantA = '11111111-1111-4111-8111-111111111111', tenantB = '22222222-2222-4222-8222-222222222222';
let permissions, scopedCapabilities;
beforeEach(() => {
  vi.resetAllMocks(); authState.id = 'owner-a'; scopedCapabilities = {}; permissions = ['orders:view', 'orders:create', 'orders:notes', 'orders:status', 'branches:view', 'carts:view'];
  api.get.mockImplementation(async url => {
    const id = url.includes(tenantA) ? tenantA : tenantB, name = id === tenantA ? 'A' : 'B';
    if (url.endsWith('/context')) return { data: { tenant: { id, name: `Negocio ${name}` }, ordersReady: true, catalogReady: true, capabilities: scopedCapabilities,
      profile: { adminRole: 'owner', actualRole: 'owner', permissions, branches: [] } } };
    if (url.endsWith('/automation')) return { data: { data: { maintenance: null, totals: [] } } };
    if (url.endsWith('/branches')) return { data: { data: [] } };
    if (url.endsWith('/records/admin')) return { data: { data: [{ _id: `pedido-${name}`, orderNumber: `PEDIDO-${name}`, customer: { name: `Comprador ${name}` }, total: 25000, status: 'pending', createdAt: '2026-01-01' }], total: 1, totalPages: 1 } };
    if (url.endsWith('/carts/summary')) return { data: { cartsWithProducts: 1 } };
    if (url.endsWith('/carts')) return { data: { data: [{ sessionId: `sesion-${name}`, userName: `Comprador carrito ${name}`, totalUnits: 1, subtotal: 25000, lifecycle: 'active' }], total: 1, totalPages: 1 } };
    throw new Error(`Solicitud inesperada: ${url}`);
  });
});
afterEach(() => { cleanup(); clearOrdersAdminQueryInflight(); });
it('la pantalla real de Pedidos consulta únicamente su negocio y cambia de contexto', async () => {
  const view = render(<MemoryRouter><Orders tenantId={tenantA} /></MemoryRouter>);
  await screen.findAllByText(/PEDIDO-A/);
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${tenantA}/orders/`))).toBe(true);
  view.rerender(<MemoryRouter><Orders tenantId={tenantB} /></MemoryRouter>);
  await screen.findAllByText(/PEDIDO-B/); expect(screen.queryAllByText(/PEDIDO-A/)).toHaveLength(0);
});
it('la pantalla real de Carritos no conserva selección ni resultados al cambiar de negocio', async () => {
  const view = render(<Carts tenantId={tenantA} />); await screen.findByText('Comprador carrito A');
  const input = screen.getByPlaceholderText('Cliente, correo, sesion o producto'); fireEvent.change(input, { target: { value: 'Privado A' } });
  view.rerender(<Carts tenantId={tenantB} />); await screen.findByText('Comprador carrito B');
  expect(screen.getByPlaceholderText('Cliente, correo, sesion o producto')).toHaveValue(''); expect(screen.queryByText('Comprador carrito A')).not.toBeInTheDocument();
  expect(api.get.mock.calls.every(([url]) => url.includes('/orders/'))).toBe(true);
});
it('dos negocios con filtros idénticos no comparten la solicitud en vuelo', async () => {
  const params = { limit: 20 };
  function List({ label }) {
    const query = useOrdersAdminQuery({ authLoading: false, hasSession: true, canView: true, params });
    return <p>{label}: {query.data[0]?.orderNumber || 'Cargando'}</p>;
  }
  render(<><TenantOrdersProvider tenantId={tenantA}><List label="Primero" /></TenantOrdersProvider><TenantOrdersProvider tenantId={tenantB}><List label="Segundo" /></TenantOrdersProvider></>);
  await screen.findByText('Primero: PEDIDO-A'); await screen.findByText('Segundo: PEDIDO-B');
  expect(api.get.mock.calls.filter(([url]) => url.endsWith('/records/admin'))).toHaveLength(2);
});
it('desmonta un borrador y aborta el contexto viejo ante una respuesta demorada', async () => {
  let resolve;
  const original = api.get.getMockImplementation();
  api.get.mockImplementation((url, options) => url.endsWith('/records/lento') ? new Promise(done => { resolve = done; }) : original(url, options));
  function Draft() { const transport = useOrdersApi(); const [draft, setDraft] = useState(''); return <><input aria-label="Borrador" value={draft} onChange={e => setDraft(e.target.value)} /><button onClick={() => transport.get('/api/orders/lento').catch(() => {})}>Consultar</button></>; }
  const view = render(<TenantOrdersProvider tenantId={tenantA}><Draft /></TenantOrdersProvider>);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Borrador' }), { target: { value: 'Privado A' } });
  fireEvent.click(screen.getByRole('button', { name: 'Consultar' }));
  const pendingOptions = api.get.mock.calls.find(([url]) => url.endsWith('/records/lento'))[1];
  view.rerender(<TenantOrdersProvider tenantId={tenantB}><Draft /></TenantOrdersProvider>);
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Borrador' })).toHaveValue(''));
  expect(pendingOptions.signal.aborted).toBe(true); resolve({ data: { private: 'Negocio A' } });
});
it('un propietario global no obtiene botones de crear o gestionar pedidos si su pertenencia no los permite', async () => {
  permissions = [];
  render(<MemoryRouter><Orders tenantId={tenantA} /></MemoryRouter>);
  await screen.findByText('No tienes permiso para consultar órdenes.');
  expect(screen.queryByRole('button', { name: /Pedido pendiente de pago/i })).not.toBeInTheDocument();
  expect(api.get.mock.calls.every(([url]) => url.endsWith('/context'))).toBe(true);
});

it('el detalle real usa notas e historial propios y no consulta módulos pendientes', async () => {
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa', original = api.get.getMockImplementation();
  api.get.mockImplementation((url, options) => /\/records\/[a-f0-9]{24}\/(notes|timeline)$/.test(url)
    ? Promise.resolve({ data: { data: [], pagination: {} } }) : original(url, options));
  render(<TenantOrdersProvider tenantId={tenantA}><OrderDetailModal open order={{ _id: id, orderNumber: 'ORDEN-A', source: 'manual',
    status: 'pending', payment: { status: 'pending_manual' }, customer: { name: 'Ana' }, items: [], total: 25000 }}
    canAddNotes canEditCustomerData /></TenantOrdersProvider>);
  await screen.findByRole('tab', { name: /Cliente e historial/i });
  expect(screen.queryByRole('tab', { name: /Posventa|Pago y factura|Peticiones y reclamos/i })).not.toBeInTheDocument();
  await waitFor(() => expect(api.get.mock.calls.some(([url]) => url.endsWith(`/${id}/timeline`))).toBe(true));
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${tenantA}/orders/`))).toBe(true);
  expect(api.get.mock.calls.some(([url]) => /refunds|returns|shipping|customer-notifications|billing/.test(url))).toBe(false);
});

it('cambiar de identidad en el mismo negocio vuelve a validar el perfil y borra el borrador', async () => {
  let resolve;
  const original = api.get.getMockImplementation();
  api.get.mockImplementation((url, options) => url.endsWith('/records/lento') ? new Promise(done => { resolve = done; }) : original(url, options));
  function Draft() {
    const transport = useOrdersApi(), [value, setValue] = useState('');
    return <><input aria-label="Borrador de identidad" value={value} onChange={e => setValue(e.target.value)} /><button onClick={() => transport.get('/api/orders/lento').catch(() => {})}>Consultar identidad</button></>;
  }
  const view = render(<TenantOrdersProvider tenantId={tenantA}><Draft /></TenantOrdersProvider>);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Borrador de identidad' }), { target: { value: 'Del operador anterior' } });
  fireEvent.click(screen.getByRole('button', { name: 'Consultar identidad' }));
  const pending = api.get.mock.calls.find(([url]) => url.endsWith('/records/lento'))[1].signal;
  authState.id = 'owner-b';
  view.rerender(<TenantOrdersProvider tenantId={tenantA}><Draft /></TenantOrdersProvider>);
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Borrador de identidad' })).toHaveValue(''));
  expect(pending.aborted).toBe(true);
  expect(api.get.mock.calls.filter(([url]) => url.endsWith('/context'))).toHaveLength(2);
  resolve({ data: { private: 'Operador anterior' } });
});

it('Pedidos muestra el estado automático con permiso de consulta aunque no permita crear pedidos', async () => {
  permissions = ['orders:view']; scopedCapabilities = { durableAutomation: true };
  render(<MemoryRouter><Orders tenantId={tenantA} /></MemoryRouter>);
  await screen.findByText('Reservas vencidas: Esperando primera ejecución.');
  expect(screen.queryByRole('button', { name: /Pedido pendiente de pago/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reanudar proceso' })).not.toBeInTheDocument();
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${tenantA}/orders/`))).toBe(true);
});
