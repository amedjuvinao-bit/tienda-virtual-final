import { useState } from 'react';
const inputClass = 'mt-1 w-full rounded-lg border bg-transparent p-2';
const buttonClass = 'rounded-lg border px-3 py-2 font-semibold disabled:opacity-50';
export default function TenantFactusConfiguration({ controller }) {
  const { data, busy, mutate } = controller, p = data.profile;
  const savedEnvironment = p.environment || 'sandbox';
  const [environment, setEnvironment] = useState(savedEnvironment);
  const [form, setForm] = useState({ issuerNit: p.issuerNit || '', clientId: '', clientSecret: '', username: '', password: '' });
  const [invoiceRange, setInvoiceRange] = useState(''), [noteRange, setNoteRange] = useState('');
  const [branches, setBranches] = useState(() => p.branchIds || []);
  const [productionConfirmed, setProductionConfirmed] = useState(false);
  const changingEnvironment = environment !== savedEnvironment, production = savedEnvironment === 'production';
  function changeEnvironment(value) {
    setEnvironment(value); setProductionConfirmed(false);
    setForm(f => ({ issuerNit: f.issuerNit, clientId: '', clientSecret: '', username: '', password: '' }));
  }
  async function save(event) {
    event.preventDefault();
    if (await mutate('put', '/profile', { ...form, environment, revision: p.revision })) setForm(f => ({ ...f, clientId: '', clientSecret: '', username: '', password: '' }));
  }
  const rangeSelect = (label, kind, value, onChange, saved) => <label className="block">{label}
    <select aria-label={label} className={inputClass} value={value || String(saved || '')} onChange={e => onChange(e.target.value)} disabled={busy || changingEnvironment}>
      <option value="">Selecciona un rango</option>
      {(p.ranges || []).filter(r => r.document === kind).map(r => <option key={r.id} value={r.id} disabled={!r.eligible}>{r.prefix || r.id}{r.eligible ? '' : ' · No disponible'}</option>)}
    </select>
  </label>;
  return <div className="grid gap-4 lg:grid-cols-3">
    <form aria-label="Credenciales Factus" onSubmit={save} className="space-y-3 rounded-xl border p-4">
      <h3 className="text-base font-bold">1. Conecta tu cuenta de Factus</h3>
      <a href="https://www.factus.com.co" target="_blank" rel="noopener noreferrer" className="underline">Obtener mi cuenta y credenciales de Factus</a>
      <label className="block">Entorno de Factus<select aria-label="Entorno de Factus" className={inputClass} value={environment} disabled={busy} onChange={e => changeEnvironment(e.target.value)}><option value="sandbox">Sandbox · pruebas</option><option value="production">Producción · documentos reales</option></select></label>
      <p>{changingEnvironment ? 'Al cambiar de entorno, escribe sus cuatro credenciales y guarda antes de verificar. Las claves anteriores no se reutilizan.' : 'Las claves guardadas se conservan al dejar los campos vacíos. Guardar exige verificar y activar otra vez.'}</p>
      <label className="block">NIT sin dígito de verificación<input className={inputClass} aria-label="NIT de Factus" value={form.issuerNit} onChange={e => setForm(f => ({ ...f, issuerNit: e.target.value }))} disabled={busy} /></label>
      {[['clientId', 'Client ID'], ['clientSecret', 'Client Secret'], ['username', 'Usuario Factus'], ['password', 'Contraseña Factus']].map(([field, label]) => <label key={field} className="block">{label}<input aria-label={label} className={inputClass} type="password" autoComplete="new-password" value={form[field]} onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} disabled={busy} required={changingEnvironment || !p.configured} /></label>)}
      <button type="submit" className={buttonClass} disabled={busy}>Guardar credenciales</button>
    </form>
    <div className="space-y-3 rounded-xl border p-4">
      <h3 className="text-base font-bold">2. Comprueba la numeración</h3>
      <p>Se verifican la empresa y los rangos de tu cuenta en {production ? 'Producción' : 'Sandbox'}. Esta comprobación no emite documentos.</p>
      <button type="button" className={buttonClass} disabled={busy || !p.configured || changingEnvironment} onClick={() => mutate('post', '/verify', { revision: p.revision })}>Verificar conexión y rangos</button>
      <p role="status">{p.verifiedAt ? `Conexión verificada en ${production ? 'Producción' : 'Sandbox'}.` : 'Conexión pendiente de verificar.'}</p>
      {rangeSelect('Rango de facturas', '21', invoiceRange, setInvoiceRange, p.invoiceRangeId)}
      {rangeSelect('Rango de notas crédito', '22', noteRange, setNoteRange, p.creditNoteRangeId)}
    </div>
    <div className="space-y-3 rounded-xl border p-4">
      <h3 className="text-base font-bold">{production ? '3. Activa la facturación real' : '3. Activa las pruebas del negocio'}</h3>
      <p>{production ? 'Al activar, los nuevos pagos manuales confirmados de las sedes elegidas generarán documentos fiscales reales. Los pagos y documentos de prueba conservan su entorno.' : 'Los pagos manuales confirmados de las sedes elegidas se facturan en Sandbox.'} El envío automático por correo sigue pendiente.</p>
      {data.branches.map(b => <label className="flex items-start gap-2" key={b._id}><input type="checkbox" checked={branches.includes(b._id)} disabled={busy || changingEnvironment} onChange={e => setBranches(ids => e.target.checked ? [...ids, b._id] : ids.filter(id => id !== b._id))} />{b.name}</label>)}
      {production && !p.enabled && <label className="flex items-start gap-2"><input type="checkbox" checked={productionConfirmed} disabled={busy || changingEnvironment} onChange={e => setProductionConfirmed(e.target.checked)} />Confirmo que autorizo documentos fiscales reales para este negocio.</label>}
      <p role="status">{p.enabled ? (production ? 'Facturación real activa.' : 'Facturas automáticas de prueba activas.') : (production ? 'Facturación real desactivada.' : 'Facturas automáticas de prueba desactivadas.')}</p>
      <button type="button" className={buttonClass} disabled={busy || changingEnvironment || !p.verifiedAt || (!p.enabled && (!branches.length || (production && !productionConfirmed)))} onClick={() => mutate('post', '/activation', { revision: p.revision, enabled: !p.enabled,
        invoiceRangeId: Number(invoiceRange || p.invoiceRangeId), creditNoteRangeId: Number(noteRange || p.creditNoteRangeId), branchIds: branches,
        ...(production && !p.enabled ? { productionConfirmed } : {}) })}>{p.enabled ? (production ? 'Desactivar facturación real' : 'Desactivar pruebas') : (production ? 'Activar facturación real' : 'Activar facturas de prueba')}</button>
    </div>
  </div>;
}
