import React, { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../../lib/api';
import OrderDetailModal from '../orders/components/OrderDetailModal';
import { TenantOrdersProvider } from './TenantCatalogProvider';
import useAdminPermissions from '../security/useAdminPermissions';
const auth = vi.hoisted(() => ({ id: 'operator-a' }));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: true, adminUser: { id: auth.id, role: 'owner', permissions: ['*'] } }) }));
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const orderIdA = 'aaaaaaaaaaaaaaaaaaaaaaaa', orderIdB = 'bbbbbbbbbbbbbbbbbbbbbbbb';
let ready, permissions, stored;
const pendingOrder = id => ({ _id: id, orderNumber: id === orderIdA ? 'ORDEN-A' : 'ORDEN-B', source: 'manual', status: 'pending',
  customer: { name: 'Ana', lastname: 'Prueba' }, items: [], total: 25000, payment: { provider: 'manual', status: 'pending_manual', amount: 25000, currency: 'COP' } });
function markPaid(id, request) {
  stored[id] = { ...stored[id], status: 'paid', invoiceAutomation: { status: 'deferred', reasonCode: 'TENANT_POST_PAYMENT_NOT_READY' },
    payment: { ...stored[id].payment, status: 'paid', manualConfirmation: { ...request, confirmedAt: '2026-12-17T20:00:00Z', actorLabel: 'Operador', actorRole: 'owner' } } };
  return { data: { confirmed: true, order: { id, status: 'paid', paymentStatus: 'paid' }, postCommit: { status: 'deferred', scheduled: false } } };
}
function Detail({ id }) {
  const [order, setOrder] = useState(() => pendingOrder(id)), { can } = useAdminPermissions();
  return <OrderDetailModal open order={order} canConfirmManualPayment={can('orders:confirm_manual_payment')} onOrderUpdated={setOrder} />;
}
const app = (tenant = A, id = orderIdA) => <TenantOrdersProvider tenantId={tenant}><Detail id={id} /></TenantOrdersProvider>;
async function fillForm() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Pago manual' }));
  fireEvent.change(await screen.findByLabelText('Referencia del comprobante'), { target: { value: 'COMPROBANTE-001' } });
  fireEvent.change(screen.getByLabelText('Motivo de la confirmación'), { target: { value: 'Transferencia revisada en el banco.' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Confirmo que verifiqué/ }));
}
beforeEach(() => {
  vi.resetAllMocks(); auth.id = 'operator-a'; ready = true; permissions = ['orders:view', 'payments:view', 'orders:confirm_manual_payment'];
  stored = { [orderIdA]: pendingOrder(orderIdA), [orderIdB]: pendingOrder(orderIdB) };
  api.get.mockImplementation(async url => {
    if (url.endsWith('/context')) { const id = url.includes(A) ? A : B; return { data: { tenant: { id, name: id === A ? 'Negocio A' : 'Negocio B' },
      catalogReady: true, ordersReady: true, capabilities: { manualPayments: ready, postPaymentAutomation: false }, profile: { adminRole: 'owner', permissions, branches: [] } } }; }
    if (/\/(notes|timeline)$/.test(url)) return { data: { data: [], pagination: {} } };
    const id = url.match(/\/records\/([a-f0-9]{24})$/)?.[1]; if (id) return { data: stored[id] };
    throw new Error('Unexpected URL: ' + url);
  });
  api.post.mockImplementation(async (url, request) => markPaid(url.includes(orderIdA) ? orderIdA : orderIdB, request));
});
afterEach(cleanup);
it('el modal real confirma el pago en su negocio y no promete emisión automática', async () => {
  render(app()); await fillForm();
  expect(screen.getByRole('textbox', { name: /^Monto exacto/ })).toHaveAttribute('readonly'); expect(screen.getByLabelText('Moneda')).toHaveAttribute('readonly');
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar pago manual' })); await screen.findByText('Pago manual confirmado');
  expect(api.post).toHaveBeenCalledTimes(1); expect(api.post.mock.calls[0][0]).toBe(`/api/saas/tenants/${A}/orders/records/${orderIdA}/payments/manual-confirmation`);
  expect(api.post.mock.calls[0][1]).toEqual({ method: 'transfer', reference: 'COMPROBANTE-001', reason: 'Transferencia revisada en el banco.', amount: 25000, currency: 'COP' });
  expect(screen.queryByText('Facturación en proceso')).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Confirmar pago manual' })).not.toBeInTheDocument();
  expect(screen.getAllByText(/pendientes de habilitación/).length).toBeGreaterThan(0);
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${A}/orders/`))).toBe(true);
  expect(api.get.mock.calls.some(([url]) => /refunds|billing|invoice|shipping/.test(url))).toBe(false);
});
it('sin habilitación no abre Pago manual aunque existan permisos globales', async () => {
  ready = false; render(app()); await screen.findByRole('tab', { name: 'Cliente e historial' });
  expect(screen.queryByRole('tab', { name: 'Pago manual' })).not.toBeInTheDocument(); expect(api.post).not.toHaveBeenCalled();
});
it('el operador sin permiso de confirmación consulta el pago sin obtener el formulario', async () => {
  permissions = ['orders:view', 'payments:view']; render(app()); fireEvent.click(await screen.findByRole('tab', { name: 'Pago manual' }));
  expect(screen.queryByRole('form', { name: 'Confirmación manual de pago' })).not.toBeInTheDocument(); expect(api.post).not.toHaveBeenCalled();
});
it('exige verificar el comprobante antes de enviar', async () => {
  render(app()); fireEvent.click(await screen.findByRole('tab', { name: 'Pago manual' }));
  expect(screen.getByRole('button', { name: 'Confirmar pago manual' })).toBeDisabled(); expect(api.post).not.toHaveBeenCalled();
});
it('concilia un timeout mediante evidencia propia sin repetir el pago', async () => {
  api.post.mockImplementation(async (url, request) => { markPaid(orderIdA, request); throw { response: { status: 504 } }; });
  render(app()); await fillForm(); fireEvent.click(screen.getByRole('button', { name: 'Confirmar pago manual' }));
  await screen.findByText(/Se verificó en la orden después de perder la respuesta inicial/);
  expect(api.post).toHaveBeenCalledTimes(1); expect(screen.queryByRole('button', { name: 'Confirmar pago manual' })).not.toBeInTheDocument();
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${A}/orders/`))).toBe(true);
});
it('cambiar de negocio cancela la solicitud y descarta el comprobante sin consultas tardías', async () => {
  let finish; api.post.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = render(app()); await fillForm(); const submit = screen.getByRole('button', { name: 'Confirmar pago manual' }); fireEvent.click(submit); fireEvent.click(submit);
  expect(api.post).toHaveBeenCalledTimes(1); const signal = api.post.mock.calls[0][2].signal, before = api.get.mock.calls.filter(([url]) => url.includes(A)).length;
  view.rerender(app(B, orderIdB)); await screen.findAllByText(/ORDEN-B/); expect(signal.aborted).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: 'Pago manual' })); expect(screen.getByLabelText('Referencia del comprobante')).toHaveValue('');
  finish({ data: { confirmed: true, order: { id: orderIdA } } }); await waitFor(() => expect(screen.queryByText('Pago manual confirmado')).not.toBeInTheDocument());
  expect(api.get.mock.calls.filter(([url]) => url.includes(A))).toHaveLength(before);
});
it('cambiar de identidad borra el comprobante y vuelve a validar la pertenencia', async () => {
  const view = render(app()); await fillForm(); auth.id = 'operator-b'; view.rerender(app());
  fireEvent.click(await screen.findByRole('tab', { name: 'Pago manual' })); expect(screen.getByLabelText('Referencia del comprobante')).toHaveValue('');
  expect(api.get.mock.calls.filter(([url]) => url.endsWith('/context'))).toHaveLength(2);
});

it('la confirmación funciona bajo StrictMode sin duplicar la solicitud', async () => {
  render(<React.StrictMode>{app()}</React.StrictMode>); await fillForm();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar pago manual' })); await screen.findByText('Pago manual confirmado');
  expect(api.post).toHaveBeenCalledTimes(1);
});
