import { beforeEach, expect, it, vi } from 'vitest';
import api from '../../lib/api';
import { fetchStoreSetup, saveStoreSetup, openStoreSetup } from './storeSetupApi';
import { canAccessAdminPath } from '../security/adminPermissions';
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
beforeEach(() => vi.clearAllMocks());

it('consulta el avance mediante el cliente de sesión existente y permite cancelar la lectura', async () => {
  const signal = new AbortController().signal;
  api.get.mockResolvedValue({ data: { enabled: true, completed: 0 } });
  expect(await fetchStoreSetup({ signal })).toEqual({ enabled: true, completed: 0 });
  expect(api.get).toHaveBeenCalledWith('/api/admin/store-setup', { signal });
});
it('guarda exclusivamente el paso y la revisión', async () => {
  api.put.mockResolvedValue({ data: { currentStep: 'correo', revision: 4 } });
  expect(await saveStoreSetup('correo', 3)).toEqual({ currentStep: 'correo', revision: 4 });
  expect(api.put).toHaveBeenCalledWith('/api/admin/store-setup', { currentStep: 'correo', revision: 3 });
});
it('un permiso de configuración no concede acceso al asistente del propietario', () => {
  for (const user of [{ adminRole: 'admin' }, { adminRole: 'editor', permissions: ['*', 'settings:store'] }]) {
    expect(canAccessAdminPath(user, '/admin/configuracion/inicio')).toBe(false);
  }
  expect(canAccessAdminPath({ adminRole: 'owner' }, '/admin/configuracion/inicio')).toBe(true);
});

it('solicita apertura explícita con revisión mediante la sesión existente', async () => {
  api.post.mockResolvedValue({ data: { storefrontStatus: 'open', revision: 3 } });
  expect(await openStoreSetup(2)).toEqual({ storefrontStatus: 'open', revision: 3 });
  expect(api.post).toHaveBeenCalledWith('/api/admin/store-setup/open', { confirmOpen: true, revision: 2 });
});
