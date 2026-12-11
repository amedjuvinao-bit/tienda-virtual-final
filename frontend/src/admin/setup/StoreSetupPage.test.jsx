import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreSetupProvider, StoreSetupNotice, SETUP_PATH } from './StoreSetupContext';
import StoreSetupPage, { SETUP_STEPS } from './StoreSetupPage';
import { fetchStoreSetup, saveStoreSetup, openStoreSetup } from './storeSetupApi';

vi.mock('./storeSetupApi', () => ({ fetchStoreSetup: vi.fn(), saveStoreSetup: vi.fn(), openStoreSetup: vi.fn() }));
let state;
function initial() {
  return { enabled: true, storefrontStatus: 'preparing', currentStep: 'empresa', revision: 0, completed: 0, total: 6, configurationComplete: false, steps: SETUP_STEPS.map(item => ({ id: item.id, status: 'pending', checks: [{ label: `Revisar ${item.title}`, ready: false }] })) };
}
function Editor() {
  const navigate = useNavigate();
  return <div><label>Nombre comercial<input defaultValue="Mi tienda" /></label><button onClick={() => navigate(SETUP_PATH)}>Volver a la guía</button></div>;
}
function renderSetup({ enabled = true, path = SETUP_PATH } = {}) {
  return render(<MemoryRouter initialEntries={[path]}><StoreSetupProvider enabled={enabled}><StoreSetupNotice /><Routes>
    <Route path={SETUP_PATH} element={<StoreSetupPage />} />
    <Route path="/admin/configuracion/empresa" element={<Editor />} />
    <Route path="/admin/configuracion/correo" element={<h1>Correo existente</h1>} />
    <Route path="/admin/dashboard" element={<h1>Panel existente</h1>} />
  </Routes></StoreSetupProvider></MemoryRouter>);
}

describe('Asistente de preparación de una tienda nueva', () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.resetAllMocks();
    state = initial();
    openStoreSetup.mockImplementation(async revision => { state = { ...state, storefrontStatus: 'open', revision: revision + 1 }; return structuredClone(state); });
    fetchStoreSetup.mockImplementation(async () => structuredClone(state));
    saveStoreSetup.mockImplementation(async (currentStep, revision) => {
      if (revision !== state.revision) throw new Error('Conflicto de revisión');
      state = { ...state, currentStep, revision: revision + 1 };
      return { ok: true, currentStep, revision: state.revision };
    });
  });

  it('muestra seis pasos, avance real y requisitos sin botones para dar por completo', async () => {
    renderSetup();
    expect(await screen.findByText('0 de 6 pasos completos')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Pasos de configuración' }).querySelectorAll('button')).toHaveLength(6);
    expect(screen.getByRole('progressbar')).toHaveAttribute('value', '0');
    expect(screen.getByText('Revisar Empresa')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /publicar|abrir tienda/i })).not.toBeInTheDocument();
  });

  it('recupera el paso guardado y abre el módulo existente', async () => {
    state.currentStep = 'correo';
    renderSetup();
    expect(await screen.findByRole('heading', { name: 'Correo' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Configurar mi correo' }));
    expect(await screen.findByRole('heading', { name: 'Correo existente' })).toBeInTheDocument();
    expect(saveStoreSetup).toHaveBeenCalledWith('correo', 0);
    expect(screen.getByRole('link', { name: /Continuar configuración/ })).toHaveAttribute('href', SETUP_PATH);
  });

  it('recibe al propietario en la guía en el primer ingreso de una tienda nueva', async () => {
    renderSetup({ path: '/admin/dashboard' });
    expect(await screen.findByRole('heading', { name: 'Prepara tu tienda' })).toBeInTheDocument();
  });

  it('abrir un módulo no completa el paso; permite regresar y verificar lo guardado', async () => {
    const user = userEvent.setup();
    renderSetup();
    await user.click(await screen.findByRole('button', { name: 'Configurar mi empresa' }));
    expect(await screen.findByLabelText('Nombre comercial')).toHaveValue('Mi tienda');
    await user.click(screen.getByRole('button', { name: 'Volver a la guía' }));
    expect(await screen.findByText('0 de 6 pasos completos')).toBeInTheDocument();
    expect(screen.getByText('Por completar')).toBeInTheDocument();
    state.completed = 1;
    state.steps[0] = { id: 'empresa', status: 'complete', checks: [{ label: 'Datos guardados', ready: true }] };
    await user.click(screen.getByRole('button', { name: 'Actualizar avance' }));
    expect(await screen.findByText('1 de 6 pasos completos')).toBeInTheDocument();
    expect(screen.getByText('Datos guardados')).toBeInTheDocument();
  });

  it('mantiene montado el formulario mientras se actualiza el estado de la guía', async () => {
    renderSetup({ path: '/admin/configuracion/empresa' });
    const input = screen.getByLabelText('Nombre comercial');
    await userEvent.clear(input);
    await userEvent.type(input, 'Edición sin guardar');
    await waitFor(() => expect(fetchStoreSetup).toHaveBeenCalled());
    expect(screen.getByLabelText('Nombre comercial')).toBe(input);
    expect(input).toHaveValue('Edición sin guardar');
  });

  it('navega y guarda el siguiente paso sin completar los anteriores', async () => {
    renderSetup();
    await userEvent.click(await screen.findByRole('button', { name: /Siguiente paso/ }));
    expect(await screen.findByRole('heading', { name: 'Apariencia' })).toBeInTheDocument();
    expect(state.currentStep).toBe('apariencia');
    expect(state.completed).toBe(0);
  });

  it('un conflicto conserva el paso actual y permite recargar la revisión', async () => {
    saveStoreSetup.mockRejectedValueOnce({ response: { data: { message: 'El avance cambió en otra sesión.' } } });
    renderSetup();
    await userEvent.click(await screen.findByRole('button', { name: /Siguiente paso/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('El avance cambió en otra sesión.');
    expect(screen.getByRole('heading', { name: 'Empresa' })).toBeInTheDocument();
    state.revision = 2;
    await userEvent.click(screen.getAllByRole('button', { name: 'Actualizar avance' })[0]);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /Siguiente paso/ }));
    expect(saveStoreSetup).toHaveBeenLastCalledWith('apariencia', 2);
  });

  it('permite reintentar después de un fallo inicial sin inventar estados', async () => {
    fetchStoreSetup.mockRejectedValueOnce(new Error('Sin conexión'));
    renderSetup();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar avance' }));
    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
  });

  it('distingue una pasarela de prueba y conserva preparación al completar todo', async () => {
    state.currentStep = 'pagos';
    state.steps[3].status = 'testing';
    const view = renderSetup();
    expect(await screen.findByText('En pruebas')).toBeInTheDocument();
    expect(screen.getByText(/conexión está configurada para pruebas/)).toBeInTheDocument();
    view.unmount();
    state.configurationComplete = true;
    state.completed = 6;
    state.steps.forEach(item => { item.status = 'complete'; });
    renderSetup();
    expect(await screen.findByText('Configuración inicial completa')).toBeInTheDocument();
    expect(screen.getByText(/La tienda continúa en preparación/)).toBeInTheDocument();
  });

  it('exige confirmación del propietario y conserva la apertura al recargar', async () => {
    state.configurationComplete = true;
    state.completed = 6;
    state.steps.forEach(item => { item.status = 'complete'; });
    renderSetup();
    const button = await screen.findByRole('button', { name: 'Abrir mi tienda' });
    expect(button).toBeDisabled();
    expect(openStoreSetup).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('checkbox'));
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(openStoreSetup).toHaveBeenCalledWith(0);
    expect(await screen.findByRole('heading', { name: 'Tu tienda está abierta' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver mi tienda' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar avance' }));
    expect(await screen.findByRole('heading', { name: 'Tu tienda está abierta' })).toBeInTheDocument();
  });

  it('un rechazo de apertura mantiene preparación y obliga a volver a revisar', async () => {
    state.configurationComplete = true;
    state.completed = 6;
    openStoreSetup.mockRejectedValueOnce({ response: { data: { message: 'La configuración cambió.' } } });
    renderSetup();
    await screen.findByRole('button', { name: 'Abrir mi tienda' });
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Abrir mi tienda' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('La configuración cambió.');
    expect(screen.getByText('En preparación')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Abrir mi tienda' })).toBeDisabled();
  });

  it('no consulta ni muestra el aviso en tiendas existentes o usuarios sin acceso', async () => {
    renderSetup({ enabled: false });
    expect(screen.getByText(/disponible para el propietario/)).toBeInTheDocument();
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(fetchStoreSetup).not.toHaveBeenCalled();
  });
});
