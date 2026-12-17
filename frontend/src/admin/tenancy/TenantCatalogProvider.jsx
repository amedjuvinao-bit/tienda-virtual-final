import React, { useContext, useEffect, useState } from 'react';
import legacyApi from '../../lib/api';
import { TenantCatalogContext } from './TenantCatalogContext';
import { createTenantCatalogApi, createTenantCustomersApi } from './tenantCatalogApi';
import { createAdminCustomersApi } from '../api/adminCustomersApi';
import { createAdminSubscriptionsApi } from '../api/adminSubscriptionsApi';

export function TenantCatalogProvider({ tenantId, children, workspace = 'catalog' }) {
  // Remount the workspace on a business switch, including all modal drafts.
  return tenantId !== undefined ? <ScopedCatalog key={`${workspace}:${tenantId}`} tenantId={tenantId} workspace={workspace}>{children}</ScopedCatalog> : children;
}

export function TenantCustomersProvider(props) { return <TenantCatalogProvider {...props} workspace="customers" />; }

function ScopedCatalog({ tenantId, children, workspace: kind }) {
  const [workspace, setWorkspace] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    let api;
    try { api = (kind === 'customers' ? createTenantCustomersApi : createTenantCatalogApi)(tenantId, legacyApi); }
    catch (failure) { setWorkspace(null); setError(failure.message); return undefined; }
    setWorkspace(null);
    api.getContext().then(({ data }) => {
      if (data?.tenant?.id !== tenantId || !data.profile || !Array.isArray(data.profile.permissions)) throw new Error('No se pudo validar el acceso al negocio.');
      if (kind === 'customers' && data.customersReady !== true) throw new Error('Clientes todavía no está habilitado para este negocio.');
      if (alive) { setWorkspace({ api, context: data, ...(kind === 'customers' ? {
        customersApi: createAdminCustomersApi(api), subscriptionsApi: createAdminSubscriptionsApi(api),
      } : {}) }); setError(''); }
    }).catch(failure => { if (alive) setError(failure?.response?.data?.message || failure.message || 'No se pudo cargar el negocio.'); });
    return () => { alive = false; api.dispose(); };
  }, [tenantId, reload, kind]);
  async function prepare() {
    setBusy(true); setError('');
    try { await workspace.api.initialize(); setReload(value => value + 1); }
    catch (failure) { setError(failure?.response?.data?.message || failure.message || 'No se pudo preparar el catálogo.'); }
    finally { setBusy(false); }
  }
  if (error) return <section role="alert" className="admin-card"><p>{error}</p><button type="button" onClick={() => { setError(''); setReload(value => value + 1); }}>Reintentar</button></section>;
  if (!workspace) return <p role="status">Cargando el catálogo del negocio…</p>;
  const { api, context } = workspace;
  if (!context.catalogReady) return <section className="admin-card"><p>Prepara el catálogo de {context.tenant.name} para comenzar a registrar productos y existencias.</p>
    {context.profile.adminRole === 'owner' ? <button type="button" disabled={busy} onClick={prepare}>{busy ? 'Preparando…' : 'Preparar catálogo'}</button> : <p>El propietario debe preparar el catálogo antes de comenzar.</p>}</section>;
  return <TenantCatalogContext.Provider value={{ api, profile: context.profile, tenant: context.tenant,
    customersApi: workspace.customersApi, subscriptionsApi: workspace.subscriptionsApi }}>{children}</TenantCatalogContext.Provider>;
}

export function useCatalogApi() { return useContext(TenantCatalogContext)?.api || legacyApi; }
export function useCatalogPermission(permission) {
  const scope = useContext(TenantCatalogContext);
  return !scope || scope.profile.permissions.includes(permission);
}
