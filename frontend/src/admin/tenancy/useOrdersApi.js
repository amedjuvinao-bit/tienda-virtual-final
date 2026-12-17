import { useContext } from 'react';
import legacyApi from '../../lib/api';
import legacyCartApi from '../cartAdminApi';
import { TenantCatalogContext } from './TenantCatalogContext';

export function useOrdersWorkspace() { return useContext(TenantCatalogContext); }
export function useOrdersApi() {
  const scope = useOrdersWorkspace();
  if (!scope) return legacyApi;
  if (scope.workspace !== 'orders') throw new Error('Abre Pedidos dentro del negocio seleccionado.');
  return scope.api;
}
export function useCartAdminApi() {
  const scope = useOrdersWorkspace();
  if (!scope) return legacyCartApi;
  if (scope.workspace !== 'orders' || !scope.cartAdminApi) throw new Error('Abre Carritos dentro del negocio seleccionado.');
  return scope.cartAdminApi;
}
