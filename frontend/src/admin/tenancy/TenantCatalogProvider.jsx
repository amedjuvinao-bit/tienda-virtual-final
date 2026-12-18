import React, { useContext, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import legacyApi from '../../lib/api';
import { TenantCatalogContext } from './TenantCatalogContext';
import { createTenantCatalogApi, createTenantCustomersApi, createTenantOrdersApi, createTenantFinanceApi } from './tenantCatalogApi';
import { createAdminBillingApi } from '../billing/api/adminBillingApi';
import { createPaymentSettingsApi } from '../configuracion/api/paymentSettingsApi';
import { createCartAdminApi } from '../cartAdminApi';
import { createAdminCustomersApi } from '../api/adminCustomersApi';
import { createAdminSubscriptionsApi } from '../api/adminSubscriptionsApi';

export function TenantCatalogProvider({ tenantId, children, workspace = 'catalog' }) {
  const auth = useAuth() || {};
  const identity = String(auth.adminUser?.id || auth.adminUser?._id || '');
  // Discard drafts, data and requests when either the business or identity changes.
  if (tenantId !== undefined && auth.isAuthenticated === false) return <p role="status">{auth.authLoading ? 'Comprobando la sesión…' : 'Inicia sesión para elegir un negocio.'}</p>;
  return tenantId !== undefined ? <ScopedCatalog key={`${workspace}:${tenantId}:${identity}:${auth.isAuthenticated ?? ''}`} tenantId={tenantId} workspace={workspace}>{children}</ScopedCatalog> : children;
}

export function TenantCustomersProvider(props) { return <TenantCatalogProvider {...props} workspace="customers" />; }

export function TenantOrdersProvider(props) { return <TenantCatalogProvider {...props} workspace="orders" />; }

export function TenantFinanceProvider(props) { return <TenantCatalogProvider {...props} workspace="finance" />; }

function ScopedCatalog({ tenantId, children, workspace: kind }) {
  const [workspace, setWorkspace] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    let api;
    try { api = ({ customers: createTenantCustomersApi, orders: createTenantOrdersApi, finance: createTenantFinanceApi }[kind] || createTenantCatalogApi)(tenantId, legacyApi); }
    catch (failure) { setWorkspace(null); setError(failure.message); return undefined; }
    setWorkspace(null);
    api.getContext().then(({ data }) => {
      if (data?.tenant?.id !== tenantId || !data.profile || !Array.isArray(data.profile.permissions)) throw new Error('No se pudo validar el acceso al negocio.');
      if (kind === 'finance' && data.financeReady !== true) throw new Error('Las consultas financieras todavía no están habilitadas para este negocio.');
      if (kind === 'orders' && data.ordersReady !== true) throw new Error('Pedidos todavía no está habilitado para este negocio.');
      if (kind === 'customers' && data.customersReady !== true) throw new Error('Clientes todavía no está habilitado para este negocio.');
      if (alive) { setWorkspace({ api, context: data, generation: reload, ...(kind === 'customers' ? {
        customersApi: createAdminCustomersApi(api), subscriptionsApi: createAdminSubscriptionsApi(api),
      } : kind === 'orders' ? { cartAdminApi: createCartAdminApi(api) } : kind === 'finance' ? { billingApi: createAdminBillingApi(api), paymentSettingsApi: createPaymentSettingsApi(api) } : {}) }); setError(''); }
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
  if (!workspace || workspace.generation !== reload) return <p role="status">Cargando el negocio…</p>;
  const { api, context } = workspace;
  if (!context.catalogReady) return <section className="admin-card"><p>Prepara el catálogo de {context.tenant.name} para comenzar a registrar productos y existencias.</p>
    {context.profile.adminRole === 'owner' ? <button type="button" disabled={busy} onClick={prepare}>{busy ? 'Preparando…' : 'Preparar catálogo'}</button> : <p>El propietario debe preparar el catálogo antes de comenzar.</p>}</section>;
  return <TenantCatalogContext.Provider value={{ api, workspace: kind, cartAdminApi: workspace.cartAdminApi, profile: context.profile, tenant: context.tenant, capabilities: context.capabilities || {},
    billingApi: workspace.billingApi, paymentSettingsApi: workspace.paymentSettingsApi, customersApi: workspace.customersApi, subscriptionsApi: workspace.subscriptionsApi,
    refreshWorkspace: () => setReload(value => value + 1) }}>{children}</TenantCatalogContext.Provider>;
}

export function useCatalogApi() { return useContext(TenantCatalogContext)?.api || legacyApi; }
export function useCatalogPermission(permission) {
  const scope = useContext(TenantCatalogContext);
  return !scope || scope.profile.permissions.includes(permission);
}
