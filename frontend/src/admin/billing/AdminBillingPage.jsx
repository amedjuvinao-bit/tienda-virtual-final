// frontend/src/admin/billing/AdminBillingPage.jsx
import React, { useMemo } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ReceiptText } from 'lucide-react';

import TenantFactusPanel from '../tenancy/TenantFactusPanel';
import { TenantFinanceProvider } from '../tenancy/TenantCatalogProvider';
import { useFinanceWorkspace } from '../tenancy/useFinanceApi';
import FacturacionSection from '../configuracion/sections/FacturacionSection';
import useAdminPermissions from '../security/useAdminPermissions';
import { BASE_PATH, BILLING_TABS } from './billingConstants';
import BillingCreditNotesPanel from './panels/BillingCreditNotesPanel';
import BillingDocumentsPanel from './panels/BillingDocumentsPanel';
import BillingPendingOrdersPanel from './panels/BillingPendingOrdersPanel';
import BillingReportsPanel from './panels/BillingReportsPanel';
import BillingSummaryPanel from './panels/BillingSummaryPanel';

export default function AdminBillingPage({ tenantId }) {
  return <TenantFinanceProvider tenantId={tenantId}><BillingWorkspace /></TenantFinanceProvider>;
}

function BillingWorkspace() {
  const finance = useFinanceWorkspace();
  const location = useLocation();
  const { can } = useAdminPermissions();
  const canView = can('billing:view');
  const canConfigure = can('billing:settings');

  const visibleTabs = useMemo(
    () =>
      BILLING_TABS.filter((tab) =>
        tab.permission === 'billing:settings' ? !finance && canConfigure : canView
      ),
    [canConfigure, canView, finance]
  );

  const activeTab = useMemo(() => {
    const parts = location.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    return visibleTabs.some((tab) => tab.id === last)
      ? last
      : visibleTabs[0]?.id || 'resumen';
  }, [location.pathname, visibleTabs]);

  const activeData = visibleTabs.find((tab) => tab.id === activeTab) || visibleTabs[0] || BILLING_TABS[0];
  const ActiveIcon = activeData.icon || ReceiptText;

  const renderContent = () => {
    if (activeTab === 'configuracion') {
      return <FacturacionSection />;
    }

    if (activeTab === 'documentos') {
      return <BillingDocumentsPanel />;
    }

    if (activeTab === 'notas-credito') {
      return <BillingCreditNotesPanel />;
    }

    if (activeTab === 'ordenes') {
      return <BillingPendingOrdersPanel />;
    }

    if (activeTab === 'reportes') {
      return <BillingReportsPanel />;
    }

    return <BillingSummaryPanel />;
  };

  if (!canView && !canConfigure) return <p>No tienes permiso para consultar Facturación.</p>;

  return (
    <div className="billing-admin-page mx-auto grid max-w-7xl gap-5 p-3 md:p-5">
      {finance?.capabilities?.factusSandbox && <TenantFactusPanel />}
      <section className="billing-admin-shell overflow-hidden rounded-[32px] border shadow-sm" style={{ background: 'var(--admin-card-bg)', borderColor: 'var(--admin-card-border)', color: 'var(--admin-card-text)' }}>
        <div className="admin-module-hero flex flex-col gap-4 border-b p-5 md:flex-row md:items-center md:justify-between md:p-6" style={{ borderColor: 'var(--admin-card-border)' }}>
          <ActiveIcon className="admin-module-hero__watermark" aria-hidden="true" />
          <div className="billing-admin-hero-identity flex min-w-0 items-start gap-4">
            <span className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-3xl border" style={{ borderColor: 'var(--admin-card-border)', background: 'var(--admin-soft-bg)' }}>
              <ActiveIcon className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-black uppercase tracking-[0.2em]" style={{ color: 'var(--admin-accent, #ec4899)' }}>Facturación</p>
              <h1 className="mt-1 text-3xl font-black">{activeData.label}</h1>
              <p className="mt-1 max-w-3xl text-sm font-semibold leading-6" style={{ color: 'var(--admin-card-muted-text)' }}>{activeData.description}</p>
            </div>
          </div>
        </div>

        <div className="billing-admin-tabs-wrap overflow-x-auto border-b px-4 py-3 md:px-5" style={{ borderColor: 'var(--admin-card-border)' }}>
          <nav className="billing-admin-tabs flex min-w-max items-center gap-1.5" aria-label="Secciones de facturación">
            {visibleTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <NavLink
                  key={tab.id}
                  to={`${BASE_PATH}/${tab.id}`}
                  className="billing-admin-tab inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border px-3 py-2 text-xs font-black transition"
                  style={({ isActive }) => ({
                    borderColor: isActive ? 'var(--admin-accent, #ec4899)' : 'var(--admin-card-border)',
                    background: isActive ? 'var(--admin-active-nav-bg)' : 'var(--admin-soft-bg)',
                    color: isActive ? 'var(--admin-active-nav-text)' : 'var(--admin-card-text)',
                  })}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="billing-admin-tab-label billing-admin-tab-label--desktop">{tab.label}</span>
                  <span className="billing-admin-tab-label billing-admin-tab-label--mobile">{tab.mobileLabel || tab.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="billing-admin-content p-5 md:p-6">{finance && <p role="status" className="mb-4 text-sm">Consulta de {finance.tenant.name}. {finance.capabilities?.factusSandbox ? 'El resumen y los documentos de esta sección corresponden al entorno guardado en Factus.' : 'La emisión, sincronización y los documentos oficiales se habilitarán al completar la conexión fiscal del negocio.'}</p>}{renderContent()}</div>
      </section>
    </div>
  );
}
