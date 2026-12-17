import { useContext } from 'react';
import * as legacyCustomers from '../api/adminCustomersApi';
import * as legacySubscriptions from '../api/adminSubscriptionsApi';
import { TenantCatalogContext } from './TenantCatalogContext';

export default function useCustomersApi() {
  const scope = useContext(TenantCatalogContext);
  if (scope && !scope.customersApi) throw new Error('Abre Clientes con el contexto del negocio seleccionado.');
  return scope ? scope.customersApi : legacyCustomers;
}
export function useSubscriptionsApi() {
  const scope = useContext(TenantCatalogContext);
  if (scope && !scope.subscriptionsApi) throw new Error('Abre Suscripciones con el contexto del negocio seleccionado.');
  return scope ? scope.subscriptionsApi : legacySubscriptions;
}
