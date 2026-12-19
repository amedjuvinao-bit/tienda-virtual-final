import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { fetchStoreSetup, saveStoreSetup, openStoreSetup } from './storeSetupApi';
import './storeSetup.css';

const StoreSetupContext = createContext(null);
export const useStoreSetup = () => useContext(StoreSetupContext);
export const SETUP_PATH = '/admin/configuracion/inicio';

export function StoreSetupProvider({ enabled, children }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const savingRef = useRef(false);
  const mounted = useRef(true);
  const controller = useRef(null);

  const refresh = useCallback(async () => {
    if (!enabled || savingRef.current) return;
    const id = ++request.current;
    controller.current?.abort();
    controller.current = new AbortController();
    setLoading(true);
    setError('');
    try {
      const next = await fetchStoreSetup({ signal: controller.current.signal });
      if (id === request.current && mounted.current) setData(next);
    } catch (failure) {
      if (id === request.current && mounted.current && !controller.current?.signal.aborted) {
        setError(failure?.response?.data?.message || 'No pudimos comprobar el avance. Intenta actualizarlo.');
      }
    } finally {
      if (id === request.current && mounted.current) setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++request.current; controller.current?.abort(); };
  }, []);
  useEffect(() => { if (enabled) refresh(); else setData(null); }, [enabled, pathname, refresh]);
  useEffect(() => {
    if (enabled && data?.enabled && data.revision === 0 && !loading && !error &&
        ['/admin', '/admin/', '/admin/dashboard'].includes(pathname)) navigate(SETUP_PATH, { replace: true });
  }, [enabled, data, loading, error, pathname, navigate]);

  const selectStep = async (currentStep) => {
    if (!data?.enabled || savingRef.current || loading || error) return false;
    savingRef.current = true;
    ++request.current;
    controller.current?.abort();
    setSaving(true);
    setError('');
    try {
      const next = await saveStoreSetup(currentStep, data.revision);
      if (mounted.current) setData(previous => ({ ...previous, ...next }));
      return mounted.current;
    } catch (failure) {
      if (mounted.current) setError(failure?.response?.data?.message || 'No pudimos guardar el paso. Actualiza el avance y vuelve a intentar.');
      return false;
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  const openStore = async () => {
    if (!data?.enabled || !data.configurationComplete || data.storefrontStatus === 'open' || savingRef.current || loading || error) return false;
    savingRef.current = true;
    ++request.current;
    controller.current?.abort();
    setSaving(true);
    setError('');
    try {
      const next = await openStoreSetup(data.revision);
      if (mounted.current) {
        setData(next);
        window.dispatchEvent(new Event('rb_site_settings_updated'));
      }
      return mounted.current;
    } catch (failure) {
      if (mounted.current) setError(failure?.response?.data?.message || 'No pudimos confirmar la apertura. Actualiza el avance para comprobar el estado de la tienda.');
      return false;
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return <StoreSetupContext.Provider value={{ enabled, data, loading, saving, error, refresh, selectStep, openStore }}>{children}</StoreSetupContext.Provider>;
}

export function StoreSetupNotice() {
  const setup = useStoreSetup();
  const { pathname } = useLocation();
  if (!setup?.enabled || pathname === SETUP_PATH) return null;
  const opened = setup.data?.storefrontStatus === 'open';
  return <aside className="store-setup-notice" aria-label="Preparación de la tienda">
    <div><strong>{opened ? 'Tu tienda está abierta' : 'Tu tienda está en preparación'}</strong><span>{opened ? 'Puedes seguir administrando tu negocio desde estos módulos.' : 'Guarda tus cambios aquí y vuelve al asistente para continuar.'}</span></div>
    <Link to={SETUP_PATH}>{opened ? 'Revisar configuración' : 'Continuar configuración'} <span aria-hidden="true">→</span></Link>
  </aside>;
}
