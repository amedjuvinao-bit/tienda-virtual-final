import React, { useEffect, useState } from 'react';
import { useFinanceWorkspace } from '../../tenancy/useFinanceApi';
import useAdminPermissions from '../../security/useAdminPermissions';
import { formatCurrency, formatDate } from '../billingFormatters';
const STATES = { issued: 'Iniciado', superseded: 'Reemplazado', approved: 'Aprobado', declined: 'Rechazado', cancelled: 'Cancelado', error: 'Error', reconciliation_required: 'Requiere conciliación' };
export default function PaymentAttemptsPanel() {
  const finance = useFinanceWorkspace(), { can } = useAdminPermissions();
  const [result, setResult] = useState(null), [error, setError] = useState(''), [page, setPage] = useState(1);
  useEffect(() => {
    if (!finance || !can('payments:view')) return;
    let alive = true; setResult(null); setError('');
    finance.api.get('/api/admin/payment-attempts', { params: { page, limit: 20 } }).then(({ data }) => { if (alive) setResult(data.data); })
      .catch(error => { if (alive) setError(error?.response?.data?.message || 'No se pudieron consultar los intentos de pago.'); });
    return () => { alive = false; };
  }, [finance, page]);
  if (!finance || !can('payments:view')) return null;
  return <section className="admin-card p-5"><h2 className="text-xl font-bold">Intentos de pago</h2>
    <p className="text-sm">Historial del negocio. Un intento registrado no confirma por sí solo el pago del pedido.</p>
    {error ? <p role="alert">{error}</p> : !result ? <p role="status">Cargando intentos…</p> : <>
      {!result.rows.length ? <p>Sin intentos de pago registrados.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Pedido</th><th>Proveedor</th><th>Valor</th><th>Estado</th><th>Fecha</th></tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.id}><td>{row.orderNumber}</td><td>{row.provider}</td><td>{formatCurrency(row.amountInCents / 100)}</td><td>{STATES[row.state] || 'Pendiente'}{row.reconciliationRequired ? ' · Requiere revisión' : ''}</td><td>{formatDate(row.issuedAt)}</td></tr>)}</tbody></table></div>}
      <button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Anterior</button><span> Página {page} de {result.pages} </span><button type="button" disabled={page >= result.pages} onClick={() => setPage(value => value + 1)}>Siguiente</button>
    </>}
  </section>;
}
