import { useContext } from 'react';
import { TenantCatalogContext } from './TenantCatalogContext';
import * as legacyBillingApi from '../billing/api/adminBillingApi';
import * as legacyPaymentSettingsApi from '../configuracion/api/paymentSettingsApi';
export function useFinanceWorkspace() {
  const scope = useContext(TenantCatalogContext);
  if (scope && scope.workspace !== 'finance') throw new Error('Abre las consultas financieras desde el negocio autorizado.');
  return scope;
}
export function useBillingApi() { return useFinanceWorkspace()?.billingApi || legacyBillingApi; }
export function usePaymentSettingsApi() { return useFinanceWorkspace()?.paymentSettingsApi || legacyPaymentSettingsApi; }
