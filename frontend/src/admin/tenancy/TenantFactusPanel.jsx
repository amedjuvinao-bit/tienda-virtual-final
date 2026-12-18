import { useState } from 'react';
import { useTenantFactus } from './useTenantFactus';
import TenantFactusConfiguration from './TenantFactusConfiguration';
const ISSUES = { FACTUS_BRANCH_DISABLED: 'Habilita la facturación de la sede.', FACTUS_CUSTOMER_LAST_NAME_REQUIRED: 'Completa el apellido fiscal del comprador.', FACTUS_RANGE_INVALID: 'Verifica la numeración del entorno correspondiente.', FACTUS_AUTH_REJECTED: 'Verifica las credenciales del entorno correspondiente.', FACTUS_REMOTE_IDENTITY_MISMATCH: 'La respuesta de Factus no coincide con este documento. Requiere revisión.', FACTUS_DOCUMENT_REJECTED: 'Factus rechazó el documento. Revisa sus datos antes de conciliar.' };
const STATUS = { blocked: 'Pendiente de configuración', pending: 'Pendiente de ejecución', processing: 'Procesando', completed: 'Validado', dead: 'Necesita revisión' };
export default function TenantFactusPanel() {
  const c = useTenantFactus();
  const [note, setNote] = useState(null), [reason, setReason] = useState(''), [confirmed, setConfirmed] = useState(false);
  const production = (c.data?.profile?.environment || c.data?.jobs?.environment) === 'production';
  const realNote = note?.environment === 'production';
  const button = 'rounded-lg border px-3 py-2 font-semibold disabled:opacity-50';
  return <section aria-label="Factus por negocio" className="grid gap-4 rounded-2xl border p-4 text-sm" style={{ background: 'var(--admin-card-bg)', color: 'var(--admin-card-text)' }}>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold">Factus · {production ? 'Producción' : 'Sandbox'} del negocio</h2><p>{production ? 'Conexión de facturación real del negocio.' : 'Conexión de pruebas del negocio.'} Cada documento conserva su entorno original.</p></div><button className={button} disabled={c.busy} onClick={c.refresh}>Actualizar Factus</button></div>
    {c.error && <p role="alert">{c.error}</p>}
    {!c.data ? <p role="status">{c.error ? 'Estado no disponible.' : 'Consultando Factus…'}</p> : <>
      {c.canConfigure && <TenantFactusConfiguration controller={c} />}
      <div className="space-y-3"><h3 className="text-base font-bold">Emisiones y documentos</h3>
        {!c.data.jobs.rows.length && <p>Aún no hay tareas fiscales en este negocio.</p>}
        {c.data.jobs.rows.map(job => <article className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3" key={job._id}>
          <div className="min-w-0"><strong>{job.kind === 'invoice' ? 'Factura' : 'Nota crédito'} · {job.operation?.number || 'Sin número oficial'}</strong><p>{job.fiscalEnvironment === 'unassigned' ? 'Entorno pendiente de revisión; no se emitirá automáticamente.' : (job.operation?.environment || job.fiscalEnvironment) === 'production' ? 'Producción · documento real' : 'Sandbox · prueba'}</p><p>{STATUS[job.status] || 'Pendiente de revisión'}</p>
            {ISSUES[job.lastCode] && <p>{ISSUES[job.lastCode]}</p>}
            {job.lastCode === 'FACTUS_RECONCILIATION_REQUIRED' && <p>Se perdió la respuesta. El reintento consultará el documento existente y no repetirá la emisión.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {job.status === 'dead' && c.can('billing:retry') && <button className={button} disabled={c.busy} onClick={() => c.mutate('post', `/jobs/${job._id}/retry`, {})}>Reintentar tarea</button>}
            {job.operation?.status === 'accepted' && c.can('billing:download') && ['pdf', 'xml'].map(type => <button key={type} className={button} disabled={c.busy} onClick={() => c.download(job.operation, type)}>{type.toUpperCase()}</button>)}
            {job.kind === 'invoice' && job.operation?.status === 'accepted' && c.can('billing:credit_note') && <button className={button} disabled={c.busy} onClick={() => { setNote({ invoice: job.operation.invoice, environment: job.operation.environment || job.fiscalEnvironment || 'sandbox' }); setReason(''); setConfirmed(false); }}>{(job.operation.environment || job.fiscalEnvironment) === 'production' ? 'Nota crédito total real' : 'Nota crédito total de prueba'}</button>}
          </div>
        </article>)}
        <div className="flex flex-wrap gap-2">{c.after && <button className={button} disabled={c.busy} onClick={() => c.next('')}>Volver al inicio</button>}{c.data.jobs.nextCursor && <button className={button} disabled={c.busy} onClick={() => c.next(c.data.jobs.nextCursor)}>Ver siguientes tareas</button>}</div>
      </div>
      {note && <form aria-label={realNote ? 'Nota crédito total real' : 'Nota crédito total de prueba'} className="space-y-3 rounded-xl border p-4" onSubmit={async e => { e.preventDefault(); if (await c.mutate('post', `/invoices/${note.invoice}/credit-note`, { reason, confirmed, environment: note.environment })) setNote(null); }}>
        <h3 className="font-bold">Nota crédito total de {realNote ? 'Producción' : 'Sandbox'}</h3><p>{realNote ? 'Esta solicitud generará una nota crédito fiscal real para la factura seleccionada.' : 'Este documento fiscal de prueba no devuelve dinero ni modifica el inventario.'} {realNote && 'La nota no devuelve dinero ni modifica el inventario.'}</p>
        <label className="block">Motivo<textarea aria-label="Motivo de nota crédito" className="mt-1 w-full rounded-lg border bg-transparent p-2" value={reason} onChange={e => setReason(e.target.value)} maxLength={250} disabled={c.busy} /></label>
        <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={c.busy} />{realNote ? 'Confirmo la nota crédito total real.' : 'Confirmo la nota crédito total de prueba.'}</label>
        <button className={button} disabled={c.busy || !confirmed || reason.trim().length < 8}>Solicitar nota crédito</button> <button className={button} type="button" disabled={c.busy} onClick={() => setNote(null)}>Cancelar</button>
      </form>}
    </>}
  </section>;
}
