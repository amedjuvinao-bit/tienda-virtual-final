import React, { StrictMode, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TenantCatalogProvider, useCatalogApi } from './TenantCatalogProvider';
import useAdminPermissions from '../security/useAdminPermissions';
import api from '../../lib/api';
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ adminUser: { id: 'identity', role: 'owner', adminRole: 'owner', permissions: ['*'] } }) }));
const tenantA = '11111111-1111-4111-8111-111111111111';
const tenantB = '22222222-2222-4222-8222-222222222222';
const data = (id, role = 'owner', ready = true) => ({ tenant: { id, name: id === tenantA ? 'Negocio A' : 'Negocio B' }, catalogReady: ready,
  profile: { id: 'identity', adminRole: role, actualRole: role, permissions: role === 'member' ? ['products:view'] : ['products:view', 'products:create'] } });
beforeEach(() => vi.resetAllMocks()); afterEach(cleanup);
function Probe() {
  const client = useCatalogApi(); const { can } = useAdminPermissions(); const [draft, setDraft] = useState('');
  return <><p>{client.tenantId}</p><input aria-label="Borrador" value={draft} onChange={event => setDraft(event.target.value)} />
    <button disabled={!can('products:create')} onClick={() => client.get('/api/products/admin/list')}>Crear producto</button></>;
}
it('respeta la pertenencia aunque la identidad global sea propietaria', async () => {
  api.get.mockResolvedValue({ data: data(tenantA, 'member') });
  render(<TenantCatalogProvider tenantId={tenantA}><Probe /></TenantCatalogProvider>);
  expect(await screen.findByRole('button', { name: 'Crear producto' })).toBeDisabled();
});
it('cambiar de negocio limpia los borradores de las pantallas y los modales', async () => {
  api.get.mockImplementation(async url => ({ data: data(url.includes(tenantA) ? tenantA : tenantB) }));
  const view = render(<TenantCatalogProvider tenantId={tenantA}><Probe /></TenantCatalogProvider>);
  fireEvent.change(await screen.findByRole('textbox', { name: 'Borrador' }), { target: { value: 'Borrador del negocio A' } });
  view.rerender(<TenantCatalogProvider tenantId={tenantB}><Probe /></TenantCatalogProvider>);
  await screen.findByText(tenantB); expect(screen.getByRole('textbox', { name: 'Borrador' })).toHaveValue('');
});
it('funciona en StrictMode y prepara el catálogo solo con acción explícita del propietario', async () => {
  let ready = false;
  api.get.mockImplementation(async () => ({ data: data(tenantA, 'owner', ready) }));
  api.post.mockImplementation(async () => { ready = true; return { data: { ok: true } }; });
  render(<StrictMode><TenantCatalogProvider tenantId={tenantA}><Probe /></TenantCatalogProvider></StrictMode>);
  const prepare = await screen.findByRole('button', { name: 'Preparar catálogo' });
  expect(api.post).not.toHaveBeenCalled(); fireEvent.click(prepare);
  await screen.findByRole('textbox', { name: 'Borrador' });
  expect(api.post.mock.calls[0][0]).toBe(`/api/saas/tenants/${tenantA}/catalog/initialize`);
});
it('una pertenencia denegada o negocio inválido no muestra la tienda global', async () => {
  api.get.mockRejectedValue({ response: { status: 403, data: { message: 'No tienes acceso a este negocio.' } } });
  const view = render(<TenantCatalogProvider tenantId={tenantA}><Probe /></TenantCatalogProvider>);
  await screen.findByRole('alert'); expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  view.rerender(<TenantCatalogProvider tenantId=""><Probe /></TenantCatalogProvider>);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Elige un negocio válido'));
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});
