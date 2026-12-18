import React, { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../../lib/api';
import { TenantOrdersProvider } from './TenantCatalogProvider';
import TenantAutomationStatus from './TenantAutomationStatus';
const auth = vi.hoisted(() => ({ id: 'owner-a' }));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: true, adminUser: { id: auth.id } }) }));
const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222';
const taskId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
let response;
beforeEach(() => {
  vi.resetAllMocks(); auth.id = 'owner-a';
  response = { maintenance: { _id: taskId, status: 'pending', attempts: 0, lastSuccessAt: '2026-12-18T12:00:00Z' },
    totals: [{ _id: { kind: 'invoice', status: 'blocked' }, count: 2 }, { _id: { kind: 'fulfillment', status: 'blocked' }, count: 3 }] };
  api.get.mockImplementation(async url => {
    if (url.endsWith('/context')) return { data: { tenant: { id: url.includes(a) ? a : b, name: 'Negocio' }, ordersReady: true, catalogReady: true,
      capabilities: { durableAutomation: true }, profile: { adminRole: 'owner', permissions: ['orders:view', 'orders:status'] } } };
    if (url.endsWith('/automation')) return { data: { data: response } };
    throw new Error('Unexpected request: ' + url);
  });
});
afterEach(cleanup);
function View({ tenant = a, canRetry = true }) { return <TenantOrdersProvider tenantId={tenant}><TenantAutomationStatus canRetry={canRetry} /></TenantOrdersProvider>; }
it('muestra el proceso propio y distingue tareas bloqueadas de documentos emitidos', async () => {
  render(<View />);
  await screen.findByText('Reservas vencidas: Programado.');
  expect(screen.getByText(/Facturación pendiente de habilitación: 2/)).toHaveTextContent('Entregas automáticas pendientes de habilitación: 3');
  expect(screen.queryByRole('button', { name: 'Reanudar proceso' })).not.toBeInTheDocument();
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${a}/orders/`))).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
});
it('reanuda solo la tarea detenida con cuerpo vacío y evita solicitudes duplicadas', async () => {
  response.maintenance.status = 'dead';
  let finish;
  api.post.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<View />);
  const retry = await screen.findByRole('button', { name: 'Reanudar proceso' });
  fireEvent.click(retry); fireEvent.click(retry);
  expect(api.post).toHaveBeenCalledTimes(1);
  expect(api.post.mock.calls[0][0]).toBe(`/api/saas/tenants/${a}/orders/automation/${taskId}/retry`);
  expect(api.post.mock.calls[0][1]).toEqual({});
  response = { ...response, maintenance: { ...response.maintenance, status: 'pending', lastSuccessAt: null } };
  finish({ data: { ok: true } });
  await screen.findByText('Reservas vencidas: Esperando primera ejecución.');
});
it('muestra el próximo intento y exige permiso para reanudar una tarea detenida', async () => {
  response.maintenance = { ...response.maintenance, attempts: 1, nextAttemptAt: '2026-12-18T12:01:00Z' };
  const view = render(<View canRetry={false} />);
  await screen.findByText('Reservas vencidas: Reintento programado.');
  expect(screen.getByText(/Próximo intento:/)).toBeInTheDocument();
  response = { ...response, maintenance: { ...response.maintenance, status: 'dead' } };
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar estado' }));
  await screen.findByText('Reservas vencidas: Necesita revisión.');
  expect(screen.queryByRole('button', { name: 'Reanudar proceso' })).not.toBeInTheDocument();
  view.unmount();
});
it('al cambiar de negocio aborta el estado anterior y descarta su respuesta tardía', async () => {
  let resolve;
  const original = api.get.getMockImplementation();
  api.get.mockImplementation((url, options) => url.includes(a) && url.endsWith('/automation')
    ? new Promise(done => { resolve = done; }) : original(url, options));
  const view = render(<View />);
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  const options = api.get.mock.calls.find(([url]) => url.endsWith('/automation'))[1];
  view.rerender(<View tenant={b} />);
  await screen.findByText('Reservas vencidas: Programado.');
  expect(options.signal.aborted).toBe(true);
  resolve({ data: { data: { maintenance: { status: 'dead' }, totals: [] } } });
  await waitFor(() => expect(screen.queryByText('Reservas vencidas: Necesita revisión.')).not.toBeInTheDocument());
});
it('un reintento pendiente se descarta si cambia la identidad', async () => {
  response.maintenance.status = 'dead'; let finish;
  api.post.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<View />);
  fireEvent.click(await screen.findByRole('button', { name: 'Reanudar proceso' }));
  const options = api.post.mock.calls[0][2];
  auth.id = 'owner-b'; response = { ...response, maintenance: { status: 'pending', attempts: 0 } };
  view.rerender(<View />);
  await screen.findByText('Reservas vencidas: Esperando primera ejecución.');
  expect(options.signal.aborted).toBe(true);
  finish({ data: { ok: true } });
  await waitFor(() => expect(screen.queryByText('Reanudando…')).not.toBeInTheDocument());
});
it('StrictMode conserva la consulta vigente y un error no dispara una ruta global', async () => {
  api.get.mockImplementation(async url => {
    if (url.endsWith('/context')) return { data: { tenant: { id: a }, ordersReady: true, catalogReady: true, profile: { permissions: ['orders:view'] } } };
    throw new Error('offline');
  });
  render(<StrictMode><View /></StrictMode>);
  await screen.findByRole('alert');
  expect(screen.getByText('Estado no disponible.')).toBeInTheDocument();
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${a}/orders/`))).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
});
