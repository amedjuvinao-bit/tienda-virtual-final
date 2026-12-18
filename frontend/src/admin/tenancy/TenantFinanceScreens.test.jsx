import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from '../../lib/api';
import Billing from '../billing/AdminBillingPage';
import Payments from '../configuracion/sections/PagosSection';
import { TenantFinanceProvider } from './TenantCatalogProvider';
import { useBillingApi } from './useFinanceApi';
const identity = vi.hoisted(() => ({ id: 'one', authenticated: true }));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: identity.authenticated, adminUser: { id: identity.id, role: 'owner', permissions: ['*'] } }) }));
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
let permissions;
const settings = { active: false, provider: 'wompi', mode: 'sandbox', enableWebhook: false, currency: 'COP', credentials: { wompi: { publicKey: 'pub_test_example' } } };
beforeEach(() => {
  vi.resetAllMocks(); identity.id = 'one'; identity.authenticated = true;
  permissions = ['billing:view', 'billing:download', 'payments:view', 'settings:payments'];
  api.get.mockImplementation(async url => {
    const id = url.includes(A) ? A : B, name = id === A ? 'A' : 'B';
    if (url.endsWith('/context')) return { data: { tenant: { id, name: `Negocio ${name}` }, catalogReady: true, financeReady: true, profile: { adminRole: 'owner', permissions } } };
    if (url.endsWith('/payment-settings')) return { data: { settings, revision: 1 } };
    if (url.endsWith('/payment-attempts')) return { data: { data: { rows: [{ id: name, orderNumber: `PEDIDO-${name}`, provider: 'wompi', state: 'issued', amountInCents: 10000 }], total: 1, pages: 1 } } };
    if (url.endsWith('/billing/documents')) return { data: { data: { rows: [{ id: name, invoiceNumber: `INV-${name}`, orderNumber: `ORD-${name}`, status: 'validated', customer: { businessName: `Cliente ${name}` }, totals: { total: 100 }, provider: { name: 'factus' } }], total: 1, pages: 1 } } };
    if (url.endsWith('/billing/summary')) return { data: { data: { emitted: 1 } } };
    if (url.endsWith('/billing/pending-orders') || url.endsWith('/billing/credit-notes')) return { data: { data: { rows: [], total: 0, pages: 1 } } };
    if (url.endsWith('/billing/reports')) return { data: { data: { metrics: {}, rows: [], breakdowns: {} } } };
    throw new Error(`Unexpected URL: ${url}`);
  });
  api.put.mockResolvedValue({ data: { settings, revision: 2, message: 'Borrador guardado.' } });
});
afterEach(cleanup);
it('la pantalla real de Facturación consulta solo su negocio y deshabilita efectos fiscales', async () => {
  render(<MemoryRouter initialEntries={['/admin/facturacion/documentos']}><Billing tenantId={A} /></MemoryRouter>);
  await screen.findAllByText('INV-A');
  for (const name of ['Factura', 'Sincronizar', 'PDF', 'XML']) expect(screen.getByRole('button', { name, exact: true })).toBeDisabled();
  expect(screen.queryByRole('link', { name: /Configuración/ })).not.toBeInTheDocument();
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${A}/finance/`))).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
});
it('cambiar de negocio elimina resultados y búsqueda fiscal anterior', async () => {
  const view = render(<MemoryRouter initialEntries={['/admin/facturacion/documentos']}><Billing tenantId={A} /></MemoryRouter>);
  await screen.findAllByText('INV-A');
  const search = screen.getByRole('textbox'); fireEvent.change(search, { target: { value: 'Privado A' } });
  view.rerender(<MemoryRouter initialEntries={['/admin/facturacion/documentos']}><Billing tenantId={B} /></MemoryRouter>);
  await screen.findAllByText('INV-B'); expect(screen.queryAllByText('INV-A')).toHaveLength(0); expect(screen.getByRole('textbox')).toHaveValue('');
});
it('Pagos conserva el editor, muestra su historial y guarda un borrador sin consultar identidad o proveedor global', async () => {
  render(<Payments tenantId={A} />);
  await screen.findByText('PEDIDO-A');
  expect(screen.getByRole('option', { name: 'Producción' })).toBeDisabled();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Abrir Credenciales' }));
  const input = screen.getByPlaceholderText('prv_test_…'); fireEvent.change(input, { target: { value: 'draft-secret-A' } });
  expect(screen.getByRole('button', { name: /Probar conexión/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  expect(api.put.mock.calls[0][0]).toBe(`/api/saas/tenants/${A}/finance/payment-settings`);
  expect(api.put.mock.calls[0][1].settings).toMatchObject({ active: false, mode: 'sandbox', enableWebhook: false });
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${A}/finance/`))).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
});
it('cambiar de operador borra credenciales sin guardar y vuelve a comprobar la pertenencia', async () => {
  const view = render(<Payments tenantId={A} />); await screen.findByText('PEDIDO-A');
  fireEvent.click(screen.getByRole('button', { name: 'Abrir Credenciales' })); fireEvent.change(screen.getByPlaceholderText('prv_test_…'), { target: { value: 'secret-before-switch' } });
  identity.id = 'two'; view.rerender(<Payments tenantId={A} />); await screen.findByText('PEDIDO-A');
  fireEvent.click(screen.getByRole('button', { name: 'Abrir Credenciales' })); expect(screen.getByPlaceholderText('prv_test_…')).toHaveValue('');
  expect(api.get.mock.calls.filter(([url]) => url.endsWith('/context'))).toHaveLength(2);
});
it('el miembro sin permiso no consulta registros aunque sea propietario global', async () => {
  permissions = [];
  render(<Payments tenantId={A} />); await screen.findByText('No tienes permiso para configurar Pagos.');
  expect(api.get.mock.calls.every(([url]) => url.endsWith('/context'))).toBe(true);
});
it('el cierre de sesión elimina el espacio financiero', async () => {
  const view = render(<Payments tenantId={A} />); await screen.findByText('PEDIDO-A');
  identity.authenticated = false; view.rerender(<Payments tenantId={A} />);
  expect(screen.queryByText('PEDIDO-A')).not.toBeInTheDocument(); expect(screen.getByRole('status')).toHaveTextContent('Inicia sesión');
});
it('un fallo de pertenencia no provoca consultas globales de respaldo', async () => {
  api.get.mockRejectedValue(new Error('Sin pertenencia'));
  render(<MemoryRouter><Billing tenantId={A} /></MemoryRouter>);
  await screen.findByRole('alert'); expect(api.get).toHaveBeenCalledTimes(1);
});
it('las respuestas tardías del negocio anterior se cancelan', async () => {
  let finish; const original = api.get.getMockImplementation();
  api.get.mockImplementation((url, opts) => url.endsWith('/billing/slow') ? new Promise(resolve => { finish = resolve; }) : original(url, opts));
  function Query() { const billing = useBillingApi(); return <button onClick={() => billing.getBillingSummary().catch(() => {})}>Consultar</button>; }
  // Use the real summary path with a pending response after the context loads.
  const view = render(<TenantFinanceProvider tenantId={A}><Query /></TenantFinanceProvider>); await screen.findByRole('button', { name: 'Consultar' });
  api.get.mockImplementation((url, opts) => url.endsWith('/billing/summary') ? new Promise(resolve => { finish = resolve; }) : original(url, opts));
  fireEvent.click(screen.getByRole('button', { name: 'Consultar' }));
  const signal = api.get.mock.calls.find(([url]) => url.endsWith('/billing/summary'))[1].signal;
  view.rerender(<TenantFinanceProvider tenantId={B}><Query /></TenantFinanceProvider>);
  await screen.findByRole('button', { name: 'Consultar' }); expect(signal.aborted).toBe(true); finish({ data: { data: { private: 'A' } } });
});
