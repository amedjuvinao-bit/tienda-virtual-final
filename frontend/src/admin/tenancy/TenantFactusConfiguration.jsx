import { useState } from 'react';
const inputClass = 'mt-1 w-full rounded-lg border bg-transparent p-2';
const buttonClass = 'rounded-lg border px-3 py-2 font-semibold disabled:opacity-50';
export default function TenantFactusConfiguration({ controller }) {
  const { data, busy, mutate } = controller, p = data.profile;
  const [form, setForm] = useState({ issuerNit: '', clientId: '', clientSecret: '', username: '', password: '' });
  const [invoiceRange, setInvoiceRange] = useState(''), [noteRange, setNoteRange] = useState('');
  const [branches, setBranches] = useState(() => p.branchIds || []);
  async function save(event) {
    event.preventDefault();
    if (await mutate('put', '/profile', { ...form, issuerNit: form.issuerNit || p.issuerNit || '', revision: p.revision })) setForm({ issuerNit: '', clientId: '', clientSecret: '', username: '', password: '' });
  }
  const rangeSelect = (label, kind, value, onChange, saved) => <label className="block">{label}
    <select aria-label={label} className={inputClass} value={value || String(saved || '')} onChange={e => onChange(e.target.value)} disabled={busy}>
      <option value="">Selecciona un rango</option>
      {(p.ranges || []).filter(r => r.document === kind).map(r => <option key={r.id} value={r.id} disabled={!r.eligible}>{r.prefix || r.id}{r.eligible ? '' : ' · No disponible'}</option>)}
    </select>
  </label>;
  return <div className="grid gap-4 lg:grid-cols-3">
    <form aria-label="Credenciales Factus Sandbox" onSubmit={save} className="space-y-3 rounded-xl border p-4">
      <h3 className="text-base font-bold">1. Conecta tu cuenta Sandbox</h3>
      <p>Las claves guardadas se conservan al dejar los campos vacíos. Cambiarlas exige verificar la conexión otra vez.</p>
      <label className="block">NIT sin dígito de verificación<input className={inputClass} aria-label="NIT de Factus" value={form.issuerNit || p.issuerNit || ''} onChange={e => setForm(f => ({ ...f, issuerNit: e.target.value }))} disabled={busy} /></label>
      {[['clientId', 'Client ID'], ['clientSecret', 'Client Secret'], ['username', 'Usuario Factus'], ['password', 'Contraseña Factus']].map(([field, label]) => <label key={field} className="block">{label}<input aria-label={label} className={inputClass} type="password" autoComplete="new-password" value={form[field]} onChange={e => setForm(f => ({ ...f, [field]: e.target.value }))} disabled={busy} /></label>)}
      <button type="submit" className={buttonClass} disabled={busy}>Guardar credenciales</button>
    </form>
    <div className="space-y-3 rounded-xl border p-4">
      <h3 className="text-base font-bold">2. Comprueba la numeración</h3>
      <p>Se verifican la empresa y los rangos de tu cuenta. Esta comprobación no emite documentos.</p>
      <button type="button" className={buttonClass} disabled={busy || !p.configured} onClick={() => mutate('post', '/verify', { revision: p.revision })}>Verificar conexión y rangos</button>
      <p role="status">{p.verifiedAt ? 'Conexión verificada en Sandbox.' : 'Conexión pendiente de verificar.'}</p>
      {rangeSelect('Rango de facturas', '21', invoiceRange, setInvoiceRange, p.invoiceRangeId)}
      {rangeSelect('Rango de notas crédito', '22', noteRange, setNoteRange, p.creditNoteRangeId)}
    </div>
    <div className="space-y-3 rounded-xl border p-4">
      <h3 className="text-base font-bold">3. Activa las pruebas del negocio</h3>
      <p>Los pagos manuales confirmados de las sedes elegidas se facturan en Sandbox. El correo permanece desactivado.</p>
      {data.branches.map(b => <label className="flex items-start gap-2" key={b._id}><input type="checkbox" checked={branches.includes(b._id)} disabled={busy} onChange={e => setBranches(ids => e.target.checked ? [...ids, b._id] : ids.filter(id => id !== b._id))} />{b.name}</label>)}
      <p role="status">{p.enabled ? 'Facturas automáticas de prueba activas.' : 'Facturas automáticas de prueba desactivadas.'}</p>
      <button type="button" className={buttonClass} disabled={busy || !p.verifiedAt || (!p.enabled && !branches.length)} onClick={() => mutate('post', '/activation', { revision: p.revision, enabled: !p.enabled,
        invoiceRangeId: Number(invoiceRange || p.invoiceRangeId), creditNoteRangeId: Number(noteRange || p.creditNoteRangeId), branchIds: branches })}>{p.enabled ? 'Desactivar pruebas' : 'Activar facturas de prueba'}</button>
    </div>
  </div>;
}
