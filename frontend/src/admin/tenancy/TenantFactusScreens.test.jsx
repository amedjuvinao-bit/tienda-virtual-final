import React, { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import api from '../../lib/api';
import Billing from '../billing/AdminBillingPage';
import { TenantFinanceProvider } from './TenantCatalogProvider';
import TenantFactusPanel from './TenantFactusPanel';
const auth = vi.hoisted(() => ({ id: 'owner-a' }));
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: true, adminUser: { id: auth.id } }) }));
const a = '11111111-1111-4111-8111-111111111111', b = '22222222-2222-4222-8222-222222222222', id = 'a'.repeat(24), branch = 'b'.repeat(24);
let profile, permissions, jobStatus, jobEnvironment;
beforeEach(() => {
  vi.resetAllMocks(); auth.id = 'owner-a'; jobStatus = 'completed'; jobEnvironment = 'sandbox';
  permissions = ['billing:view', 'billing:settings', 'billing:create', 'billing:retry', 'billing:download', 'billing:credit_note'];
  profile = { environment: 'sandbox', configured: true, revision: 1, issuerNit: '900000001', verifiedAt: null, enabled: false, ranges: [], branchIds: [] };
  api.get.mockImplementation(async url => {
    const tenant = url.includes(a) ? a : b;
    if (url.endsWith('/context')) return { data: { tenant: { id: tenant }, catalogReady: true, financeReady: true, capabilities: { factusSandbox: true }, profile: { adminRole: 'owner', permissions } } };
    if (url.endsWith('/factus/profile')) return { data: { data: profile } };
    if (url.endsWith('/factus/branches')) return { data: { data: [{ _id: branch, name: 'Sede del negocio' }] } };
    if (url.endsWith('/factus/jobs')) return { data: { data: { rows: [{ _id: id, kind: 'invoice', status: jobStatus,
      operation: { _id: 'c'.repeat(24), invoice: 'd'.repeat(24), number: tenant === a ? 'SETP-A' : 'SETP-B', status: 'accepted', environment: jobEnvironment } }], nextCursor: null } } };
    if (url.endsWith('/billing/summary')) return { data: { data: { provider: 'factus', mode: profile.environment === 'production' ? 'production' : 'habilitacion' } } };
    if (/\/billing\/(documents|credit-notes|pending-orders)$/.test(url)) return { data: { data: { rows: [], total: 0, pages: 1 } } };
    throw new Error('Unexpected URL: ' + url);
  });
  api.put.mockImplementation(async (_url, body) => { profile = { ...profile, revision: profile.revision + 1, issuerNit: body.issuerNit, environment: body.environment, enabled: false, verifiedAt: null, ranges: [], branchIds: [] }; return { data: { data: profile } }; });
  api.post.mockImplementation(async (url, body) => {
    if (url.endsWith('/verify')) profile = { ...profile, verifiedAt: '2026-12-18T12:00:00Z', ranges: [{ id: 11, document: '21', prefix: 'SETP', eligible: true }, { id: 12, document: '22', prefix: 'NC', eligible: true }] };
    if (url.endsWith('/activation')) profile = { ...profile, enabled: body.enabled, branchIds: body.enabled ? body.branchIds : profile.branchIds };
    return { data: { data: profile } };
  });
});
afterEach(cleanup);
const view = (tenant = a) => <TenantFinanceProvider tenantId={tenant}><TenantFactusPanel /></TenantFinanceProvider>;
it('guarda credenciales únicamente en su negocio y limpia los campos protegidos', async () => {
  render(view()); await screen.findByRole('form', { name: 'Credenciales Factus' });
  for (const [label, value] of [['Client ID', 'client-A'], ['Client Secret', 'secret-A'], ['Usuario Factus', 'user-A'], ['Contraseña Factus', 'password-A']]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar credenciales' }));
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1));
  expect(api.put.mock.calls[0][0]).toBe(`/api/saas/tenants/${a}/finance/factus/profile`);
  expect(api.put.mock.calls[0][1]).toEqual({ revision: 1, environment: 'sandbox', issuerNit: '900000001', clientId: 'client-A', clientSecret: 'secret-A', username: 'user-A', password: 'password-A' });
  await waitFor(() => expect(screen.getByLabelText('Client Secret')).toHaveValue(''));
  expect(screen.getByLabelText('Contraseña Factus')).toHaveAttribute('type', 'password'); expect(api.post).not.toHaveBeenCalled();
});
it('verifica y activa rangos y sedes seleccionados; al pausar conserva la selección', async () => {
  render(view()); fireEvent.click(await screen.findByRole('button', { name: 'Verificar conexión y rangos' }));
  await screen.findByText('Conexión verificada en Sandbox.'); expect(api.post.mock.calls[0][1]).toEqual({ revision: 1 });
  fireEvent.change(screen.getByLabelText('Rango de facturas'), { target: { value: '11' } });
  fireEvent.change(screen.getByLabelText('Rango de notas crédito'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sede del negocio' })); fireEvent.click(screen.getByRole('button', { name: 'Activar facturas de prueba' }));
  await screen.findByText('Facturas automáticas de prueba activas.');
  expect(api.post.mock.calls[1][0]).toBe(`/api/saas/tenants/${a}/finance/factus/activation`);
  expect(api.post.mock.calls[1][1]).toEqual({ revision: 1, enabled: true, invoiceRangeId: 11, creditNoteRangeId: 12, branchIds: [branch] });
  expect(screen.getByRole('checkbox', { name: 'Sede del negocio' })).toBeChecked(); fireEvent.click(screen.getByRole('button', { name: 'Desactivar pruebas' }));
  await screen.findByText('Facturas automáticas de prueba desactivadas.'); expect(screen.getByRole('checkbox', { name: 'Sede del negocio' })).toBeChecked();
  expect(api.post.mock.calls.some(([url]) => /validate|production|billing\/orders/.test(url))).toBe(false);
});
it('la nota total exige motivo y confirmación expresa sin ofrecer un reembolso', async () => {
  render(view()); fireEvent.click(await screen.findByRole('button', { name: 'Nota crédito total de prueba' }));
  const submit = screen.getByRole('button', { name: 'Solicitar nota crédito' }); expect(submit).toBeDisabled();
  expect(screen.getByText(/no devuelve dinero ni modifica el inventario/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Motivo de nota crédito'), { target: { value: 'Anulación fiscal de prueba' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Confirmo la nota crédito total de prueba.' })); fireEvent.click(submit);
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  expect(api.post.mock.calls[0][0]).toBe(`/api/saas/tenants/${a}/finance/factus/invoices/${'d'.repeat(24)}/credit-note`);
  expect(api.post.mock.calls[0][1]).toEqual({ reason: 'Anulación fiscal de prueba', confirmed: true, environment: 'sandbox' });
});
it('el rol de consulta no recibe credenciales ni acciones fiscales', async () => {
  permissions = ['billing:view']; jobStatus = 'dead'; render(view()); await screen.findByText(/SETP-A/);
  expect(screen.queryByRole('form')).not.toBeInTheDocument();
  for (const name of ['Nota crédito total de prueba', 'Reintentar tarea', 'PDF', 'XML']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  expect(api.get.mock.calls.some(([url]) => /factus\/(profile|branches)$/.test(url))).toBe(false);
});
it('cambiar de negocio descarta claves y una verificación tardía', async () => {
  let finish; api.post.mockImplementation(() => new Promise(resolve => { finish = resolve; })); const app = render(view());
  fireEvent.change(await screen.findByLabelText('Client Secret'), { target: { value: 'draft-A' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verificar conexión y rangos' })); const signal = api.post.mock.calls[0][2].signal;
  app.rerender(view(b)); await screen.findByText(/SETP-B/); expect(signal.aborted).toBe(true); expect(screen.getByLabelText('Client Secret')).toHaveValue('');
  finish({ data: { data: { enabled: true } } }); await waitFor(() => expect(screen.queryByText('Facturas automáticas de prueba activas.')).not.toBeInTheDocument());
});
it('StrictMode y cambiar de identidad borran los borradores de claves', async () => {
  const app = render(<StrictMode>{view()}</StrictMode>); fireEvent.change(await screen.findByLabelText('Contraseña Factus'), { target: { value: 'private-draft' } });
  auth.id = 'owner-b'; app.rerender(<StrictMode>{view()}</StrictMode>); await waitFor(() => expect(screen.getByLabelText('Contraseña Factus')).toHaveValue(''));
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${a}/finance/`))).toBe(true);
});
it('la pantalla de Facturación presenta Sandbox y mantiene cerrada la configuración global', async () => {
  render(<MemoryRouter initialEntries={['/admin/facturacion/documentos']}><Billing tenantId={a} /></MemoryRouter>);
  await screen.findByRole('region', { name: 'Factus por negocio' }); await screen.findByText(/SETP-A/);
  expect(api.get.mock.calls.every(([url]) => url.startsWith(`/api/saas/tenants/${a}/finance/`))).toBe(true);
  expect(screen.queryByRole('link', { name: /Configuración/ })).not.toBeInTheDocument();
});
it('cambiar a Producción limpia claves y exige guardar y verificar su propia cuenta', async () => {
  render(view());
  fireEvent.change(await screen.findByLabelText('Client Secret'), { target: { value: 'sandbox-draft' } });
  fireEvent.change(screen.getByLabelText('Entorno de Factus'), { target: { value: 'production' } });
  expect(screen.getByLabelText('Client Secret')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Verificar conexión y rangos' })).toBeDisabled();
  for (const [label, value] of [['Client ID', 'prod-client'], ['Client Secret', 'prod-secret'], ['Usuario Factus', 'prod-user'], ['Contraseña Factus', 'prod-password']]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar credenciales' }));
  await screen.findByText('Facturación real desactivada.');
  expect(api.put.mock.calls[0][1]).toMatchObject({ environment: 'production', clientId: 'prod-client', password: 'prod-password' });
  expect(screen.getByRole('button', { name: 'Activar facturación real' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Confirmo que autorizo documentos fiscales reales para este negocio.' })).not.toBeChecked();
  expect(api.post).not.toHaveBeenCalled();
});
it('Producción no se activa sin la confirmación expresa de documentos reales', async () => {
  profile = { ...profile, environment: 'production', verifiedAt: '2026-12-18T16:00:00Z', ranges: [{ id: 11, document: '21', eligible: true }, { id: 12, document: '22', eligible: true }] };
  render(view()); await screen.findByText('Facturación real desactivada.');
  fireEvent.change(screen.getByLabelText('Rango de facturas'), { target: { value: '11' } });
  fireEvent.change(screen.getByLabelText('Rango de notas crédito'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sede del negocio' }));
  const activate = screen.getByRole('button', { name: 'Activar facturación real' }); expect(activate).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Confirmo que autorizo documentos fiscales reales para este negocio.' }));
  fireEvent.click(activate); await screen.findByText('Facturación real activa.');
  expect(api.post.mock.calls[0][1]).toEqual({ revision: 1, enabled: true, invoiceRangeId: 11, creditNoteRangeId: 12, branchIds: [branch], productionConfirmed: true });
});
it('la nota histórica de Producción conserva su entorno aunque el panel esté en Sandbox', async () => {
  jobEnvironment = 'production'; render(view());
  fireEvent.click(await screen.findByRole('button', { name: 'Nota crédito total real' }));
  expect(screen.getByRole('form', { name: 'Nota crédito total real' })).toBeInTheDocument();
  expect(screen.getByText(/Esta solicitud generará una nota crédito fiscal real/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Motivo de nota crédito'), { target: { value: 'Anulación fiscal del documento' } });
  const submit = screen.getByRole('button', { name: 'Solicitar nota crédito' }); expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Confirmo la nota crédito total real.' })); fireEvent.click(submit);
  await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  expect(api.post.mock.calls[0][1]).toEqual({ reason: 'Anulación fiscal del documento', confirmed: true, environment: 'production' });
});
it('cambiar de operador borra una confirmación de producción todavía sin enviar', async () => {
  profile = { ...profile, environment: 'production' }; const app = render(view());
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Confirmo que autorizo documentos fiscales reales para este negocio.' }));
  auth.id = 'owner-b'; app.rerender(view());
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Confirmo que autorizo documentos fiscales reales para este negocio.' })).not.toBeChecked());
  expect(api.post).not.toHaveBeenCalled();
});
it('guardar otro entorno recarga el resumen de la pantalla completa', async () => {
  render(<MemoryRouter initialEntries={['/admin/facturacion']}><Billing tenantId={a} /></MemoryRouter>);
  await waitFor(() => expect(api.get.mock.calls.some(([url]) => url.endsWith('/billing/summary'))).toBe(true));
  const before = api.get.mock.calls.filter(([url]) => url.endsWith('/billing/summary')).length;
  fireEvent.change(await screen.findByLabelText('Entorno de Factus'), { target: { value: 'production' } });
  for (const label of ['Client ID', 'Client Secret', 'Usuario Factus', 'Contraseña Factus']) fireEvent.change(screen.getByLabelText(label), { target: { value: 'prod-value' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar credenciales' }));
  await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url.endsWith('/billing/summary')).length).toBeGreaterThan(before));
  await screen.findByText('Facturación real desactivada.');
});
