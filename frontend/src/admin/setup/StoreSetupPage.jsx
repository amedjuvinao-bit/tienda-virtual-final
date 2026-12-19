import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, RefreshCw, Store, Palette, Package, CreditCard, Truck, Mail } from 'lucide-react';
import { useStoreSetup } from './StoreSetupContext';

export const SETUP_STEPS = [
  { id: 'empresa', title: 'Empresa', icon: Store, route: '/admin/configuracion/empresa', action: 'Configurar mi empresa', description: 'Define cómo se llama tu tienda, cómo pueden contactarte y desde dónde opera.' },
  { id: 'apariencia', title: 'Apariencia', icon: Palette, route: '/admin/apariencia', action: 'Diseñar mi tienda', description: 'Personaliza el logo, los colores y las secciones. Guarda una primera versión del diseño.' },
  { id: 'catalogo', title: 'Catálogo', icon: Package, route: '/admin/productos', action: 'Preparar mi catálogo', description: 'Crea tus categorías y agrega productos. Actívalos y déjalos visibles para comprobar este paso.' },
  { id: 'pagos', title: 'Pagos', icon: CreditCard, route: '/admin/configuracion/pagos', action: 'Configurar mis pagos', description: 'Elige cómo recibirás el dinero. Las pasarelas en modo de prueba se muestran como «En pruebas».' },
  { id: 'envios', title: 'Envíos', icon: Truck, route: '/admin/configuracion/envios', action: 'Configurar mis envíos', description: 'Guarda las tarifas y revisa el origen de los despachos. Si tu operación no cobra envío, guarda esa decisión en el formulario.' },
  { id: 'correo', title: 'Correo', icon: Mail, route: '/admin/configuracion/correo', action: 'Configurar mi correo', description: 'Conecta tu correo, envía una prueba y actívalo para las notificaciones de la tienda.' },
];
const STATUS = { complete: 'Completo', testing: 'En pruebas', pending: 'Pendiente' };

export default function StoreSetupPage() {
  const setup = useStoreSetup();
  const navigate = useNavigate();
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => { setConfirmed(false); }, [setup?.data, setup?.error]);
  if (!setup?.enabled) return <div className="store-setup"><h1>Configuración inicial</h1><p>Este asistente está disponible para el propietario de una tienda nueva.</p></div>;
  const { data, loading, saving, error, refresh, selectStep, openStore } = setup;
  const opened = data?.storefrontStatus === 'open';
  const busy = loading || saving;
  const selected = SETUP_STEPS.find(item => item.id === data?.currentStep) || SETUP_STEPS[0];
  const index = SETUP_STEPS.indexOf(selected);
  const state = data?.steps?.find(item => item.id === selected.id);
  const openEditor = async () => { if (await selectStep(selected.id)) navigate(selected.route); };

  return <div className="store-setup" aria-busy={busy}>
    <header className="store-setup-header">
      <div><span className="store-setup-eyebrow">CONFIGURACIÓN INICIAL</span><h1>{opened ? 'Tu tienda está abierta' : 'Prepara tu tienda'}</h1><p>Un paso a la vez. Tus datos se guardan en cada módulo y puedes continuar después.</p></div>
      <span className="store-setup-badge" data-open={opened}>{opened ? 'Abierta' : 'En preparación'}</span>
    </header>
    {error && <div className="store-setup-error" role="alert">{error} <button type="button" onClick={refresh} disabled={busy}>Actualizar avance</button></div>}
    {!data && loading && <p role="status">Comprobando la configuración guardada…</p>}
    {data?.enabled === false && <p>Esta tienda conserva su configuración habitual y no necesita el asistente inicial.</p>}
    {data?.enabled && <>
      <div className="store-setup-progress">
        <div><strong>{data.completed} de {data.total} pasos completos</strong><button type="button" onClick={refresh} disabled={busy}><RefreshCw size={16} aria-hidden="true" />{loading ? 'Comprobando…' : 'Actualizar avance'}</button></div>
        <progress aria-label="Avance de configuración" value={data.completed} max={data.total} />
      </div>
      <div className="store-setup-workspace">
        <nav aria-label="Pasos de configuración"><ol>{SETUP_STEPS.map((item, i) => {
          const status = data.steps.find(value => value.id === item.id)?.status || 'pending';
          const Icon = item.icon;
          return <li key={item.id}><button type="button" disabled={busy || Boolean(error)} aria-current={selected.id === item.id ? 'step' : undefined} onClick={() => selectStep(item.id)}>
            <span className="store-setup-number" aria-hidden="true">{status === 'complete' ? <Check size={18} /> : String(i + 1).padStart(2, '0')}</span>
            <span><strong><Icon size={16} aria-hidden="true" />{item.title}</strong><small>{STATUS[status]}</small></span>
          </button></li>;
        })}</ol></nav>
        <section className="store-setup-detail" aria-labelledby="store-setup-step-title">
          <span className="store-setup-eyebrow">PASO {index + 1} DE {SETUP_STEPS.length}</span>
          <h2 id="store-setup-step-title">{selected.title}</h2><p>{selected.description}</p>
          <ul className="store-setup-checks">{state?.checks.map(item => <li key={item.label} data-ready={item.ready}>
            <span aria-hidden="true">{item.ready ? <Check size={18} /> : '—'}</span><span>{item.label}<small>{item.ready ? 'Comprobado' : 'Por completar'}</small></span>
          </li>)}</ul>
          {state?.status === 'testing' && <p className="store-setup-testing">La conexión está configurada para pruebas. Revísala en producción antes de abrir la tienda.</p>}
          <button type="button" className="store-setup-primary" disabled={busy || Boolean(error)} onClick={openEditor}>{saving ? 'Guardando paso…' : selected.action}<ArrowRight size={18} aria-hidden="true" /></button>
          <div className="store-setup-step-navigation">
            <button type="button" disabled={busy || Boolean(error) || index === 0} onClick={() => selectStep(SETUP_STEPS[index - 1].id)}>Anterior</button>
            <button type="button" disabled={busy || Boolean(error) || index === SETUP_STEPS.length - 1} onClick={() => selectStep(SETUP_STEPS[index + 1].id)}>Siguiente paso <ArrowRight size={16} aria-hidden="true" /></button>
          </div>
        </section>
      </div>
      <footer className="store-setup-summary">
        <strong>{opened ? 'Tu tienda ya recibe clientes' : data.configurationComplete ? 'Configuración inicial completa' : 'Avanza a tu ritmo'}</strong>
        <p>{opened ? 'Administra tus productos, pedidos y configuración desde tu cuenta.' : data.configurationComplete ? 'La tienda continúa en preparación hasta que confirmes su apertura. Revisa tu catálogo y verifica tus medios de pago antes de abrir.' : 'Puedes recorrer los pasos en cualquier orden. Cuando completes los seis, podrás confirmar la apertura de tu tienda.'}</p>
        {opened ? <Link className="store-setup-view" to="/">Ver mi tienda <ArrowRight size={18} aria-hidden="true" /></Link> : data.configurationComplete && <div className="store-setup-opening">
          <label><input type="checkbox" checked={confirmed} disabled={busy || Boolean(error)} onChange={event => setConfirmed(event.target.checked)} /><span>Revisé los datos, los productos, los pagos y los envíos de mi tienda y quiero abrirla al público.</span></label>
          <button type="button" className="store-setup-primary" disabled={!confirmed || busy || Boolean(error)} onClick={openStore}>{saving ? 'Confirmando apertura…' : 'Abrir mi tienda'}<ArrowRight size={18} aria-hidden="true" /></button>
        </div>}
      </footer>
    </>}
  </div>;
}
