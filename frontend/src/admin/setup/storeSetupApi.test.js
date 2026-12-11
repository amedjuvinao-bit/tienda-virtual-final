import { beforeEach, expect, it, vi } from 'vitest';
import api from '../../lib/api';
import { fetchStoreSetup, saveStoreSetup } from './storeSetupApi';
import { canAccessAdminPath } from '../security/adminPermissions';
vi.mock('../../lib/api', () => ({ default: { get: vi.fn(), put: vi.fn() } }));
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
