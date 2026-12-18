// frontend/src/admin/orders/components/orderDetail/OrderDetailPaymentPanel.jsx

import { useOrdersWorkspace } from '../../../tenancy/useOrdersApi';
import { ORDER_DETAIL_THEME } from './orderDetailTheme';
import {
  fmtDate,
  getOrderExchangeInfo,
  getPaymentInfo,
  toCOP,
} from './orderDetailUtils';
import OrderManualPaymentConfirmationCard from './OrderManualPaymentConfirmationCard';
import OrderManualPaymentEvidence from './OrderManualPaymentEvidence';
import { OrderDetailIcons } from './OrderDetailIcons';
import {
  InfoLine,
  MiniInfoCard,
  OrderDetailPanel,
  SectionTitle,
  SoftBadge,
} from './OrderDetailPrimitives';
import {
  getPaymentBadgeVariant,
  getPaymentDetails,
} from './orderPaymentPanelModel';
import { getPaymentState } from './orderStoryStateModel';
import { getManualOrderIdentityIssue, getOrderInvoiceIssue } from './orderInvoiceIssueModel';

export default function OrderDetailPaymentPanel({
  order,
  canConfirmManualPayment = false,
  manualPaymentConfirmation,
  onEditBilling,
}) {
  const tenantScope = useOrdersWorkspace();
  const exchange = getOrderExchangeInfo(order);
  const payment = getPaymentInfo(order);
  const paymentComplete = getPaymentState(order).complete;
  const details = getPaymentDetails(order);
  const storeCredit = order?.storeCredit || {};
  const hasStoreCredit = storeCredit.applied === true && Number(storeCredit.amount) > 0;
  const splitPayments = Array.isArray(order?.payment?.splitPayments)
    ? order.payment.splitPayments
    : [];
  const externalPayment = splitPayments.find(
    (item) => String(item?.method || '').toLowerCase() !== 'store_credit'
  );
  const storeCreditStatus =
    {
      consumed: 'Aplicado',
      reserved: 'Reservado',
      released: 'Devuelto',
    }[String(storeCredit.status || '').toLowerCase()] || 'Registrado';
  const badgeVariant = getPaymentBadgeVariant(payment.status);
  const paymentStatusLabel = exchange.noCharge ? 'Sin cobro' : payment.status;
  const invoiceIssue = getOrderInvoiceIssue(order);
  const identityIssue = getManualOrderIdentityIssue(order);
  const invoiceStatus = String(order?.invoiceAutomation?.status || '').toLowerCase();
  const invoiceRetrying = invoiceStatus === 'failed' &&
    !String(order?.electronicInvoice?.status || '').trim();
  const invoiceInProgress = !tenantScope && paymentComplete && !invoiceIssue &&
    ['pending', 'scheduling'].includes(invoiceStatus) &&
    !['accepted', 'validated'].includes(String(order?.electronicInvoice?.status || '').toLowerCase());

  return (
    <OrderDetailPanel
      style={{
        padding: 18,
      }}
    >
      <SectionTitle
        icon={OrderDetailIcons.CreditCard}
        title="Pago"
        subtitle="Información financiera y trazabilidad de la transacción"
        action={<SoftBadge variant={badgeVariant}>{paymentStatusLabel}</SoftBadge>}
      />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <MiniInfoCard
          label="Método"
          value={details.method}
          icon={OrderDetailIcons.CreditCard}
          accent
        />

        <MiniInfoCard
          label="Proveedor"
          value={payment.provider}
          icon={OrderDetailIcons.ShieldCheck}
        />

        <MiniInfoCard
          label="Moneda"
          value={payment.currency}
          icon={OrderDetailIcons.CircleDollarSign}
          code
        />

        <MiniInfoCard
          label={hasStoreCredit ? 'Total de la compra' : paymentComplete ? 'Valor pagado' : 'Total del pedido'}
          value={toCOP(hasStoreCredit || !paymentComplete ? order?.total : details.amount)}
          icon={OrderDetailIcons.CheckCircle2}
          accent
        />
      </div>

      {hasStoreCredit && (
        <div
          style={{
            border: `1px solid ${ORDER_DETAIL_THEME.cardBorder}`,
            background: ORDER_DETAIL_THEME.inputBg,
            borderRadius: 20,
            padding: 16,
            marginBottom: 16,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 850, marginBottom: 12 }}>
            Composición del pago
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: externalPayment
                ? 'repeat(2, minmax(0, 1fr))'
                : '1fr',
              gap: 12,
            }}
          >
            <MiniInfoCard
              label={`Saldo a favor · ${storeCreditStatus}`}
              value={toCOP(storeCredit.amount)}
              icon={OrderDetailIcons.CircleDollarSign}
              accent
            />
            {externalPayment && (
              <MiniInfoCard
                label={externalPayment.methodLabel || 'Pago por pasarela'}
                value={toCOP(externalPayment.amount)}
                icon={OrderDetailIcons.CreditCard}
              />
            )}
          </div>
          {Array.isArray(storeCredit.references) &&
            storeCredit.references.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <InfoLine
                  label="Saldo utilizado:"
                  value={storeCredit.references.join(', ')}
                />
              </div>
            )}
          {storeCredit.status === 'released' && storeCredit.releaseReason && (
            <div style={{ marginTop: 8 }}>
              <InfoLine
                label="Motivo de devolución:"
                value={storeCredit.releaseReason}
              />
            </div>
          )}
        </div>
      )}

      <div
        style={{
          border: `1px solid ${ORDER_DETAIL_THEME.cardBorder}`,
          background: ORDER_DETAIL_THEME.inputBg,
          borderRadius: 20,
          padding: 16,
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '12px 18px',
        }}
      >
        <InfoLine label="Referencia:" value={details.reference} strong />
        <InfoLine label="Transacción:" value={details.transactionId} />
        <InfoLine label="Autorización:" value={details.authorization} />
        <InfoLine label="Fecha de pago:" value={paymentComplete ? fmtDate(details.paidAt) : '—'} />
      </div>

      <OrderManualPaymentEvidence order={order} />
      {tenantScope && <p role="status" style={{ margin: '12px 0', color: ORDER_DETAIL_THEME.mutedText, fontSize: 13 }}>
        {tenantScope.capabilities?.factusSandbox ? 'El pago confirma la venta. La tarea fiscal se procesa según la configuración de Factus del negocio; los envíos siguen pendientes.' : 'Este registro confirma el pago recibido y la venta del negocio. La facturación y los envíos automáticos están pendientes de habilitación.'}
      </p>}
      {invoiceInProgress ? (
        <div role="status" style={{ marginTop: 16, padding: 16, borderRadius: 16, border: `1px solid ${ORDER_DETAIL_THEME.cardBorder}`, background: ORDER_DETAIL_THEME.inputBg }}>
          <strong style={{ display: 'block', fontSize: 14 }}>Facturación en proceso</strong>
          <p style={{ margin: '6px 0 0', fontSize: 13 }}>El pago ya quedó confirmado. El resultado de la factura se actualizará aquí mientras mantengas abierta la orden.</p>
        </div>
      ) : null}
      {invoiceIssue || identityIssue ? (
        <div role="alert" style={{ marginTop: 16, padding: 16, borderRadius: 16, border: '1px solid var(--admin-warning-border)', background: 'var(--admin-warning-soft-bg)', color: 'var(--admin-warning-text)' }}>
          <strong style={{ display: 'block', fontSize: 14 }}>{identityIssue ? 'Corrige la identidad del comprador' : order?.invoiceAutomation?.reasonCode === 'BRANCH_ELECTRONIC_INVOICE_DISABLED' ? 'Factura omitida al confirmar el pago' : invoiceRetrying ? 'Reintento automático de factura' : 'Factura pendiente de corrección'}</strong>
          <p style={{ margin: '6px 0 0', fontSize: 13 }}>{identityIssue || invoiceIssue}</p>
          {onEditBilling && !invoiceRetrying && order?.invoiceAutomation?.reasonCode !== 'BRANCH_ELECTRONIC_INVOICE_DISABLED' ? (
            <button type="button" onClick={onEditBilling} style={{ marginTop: 12, padding: '8px 12px', borderRadius: 10, border: '1px solid currentColor', fontWeight: 800 }}>
              Corregir datos fiscales
            </button>
          ) : null}
        </div>
      ) : null}
      <OrderManualPaymentConfirmationCard
        canConfirmManualPayment={canConfirmManualPayment}
        controller={manualPaymentConfirmation}
        order={order}
      />

      <style>
        {`
          @media (max-width: 1020px) {
            div[style*="grid-template-columns: repeat(4, minmax(0, 1fr))"] {
              grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            }
          }

          @media (max-width: 620px) {
            div[style*="grid-template-columns: repeat(4, minmax(0, 1fr))"],
            div[style*="grid-template-columns: repeat(2, minmax(0, 1fr))"] {
              grid-template-columns: 1fr !important;
            }
          }
        `}
      </style>
    </OrderDetailPanel>
  );
}
