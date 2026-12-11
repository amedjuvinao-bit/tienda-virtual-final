import React from 'react';
import { Link, useLocation } from 'react-router-dom';

export default function StorePreparationBoundary({ settings, children }) {
  const { pathname } = useLocation();
  if (pathname.startsWith('/admin') || settings?.storefrontStatus !== 'preparing') return children;
  return <main className="min-h-screen flex items-center justify-center bg-stone-50 px-6 py-16 text-center text-slate-800">
    <div className="max-w-lg"><span className="text-xs font-semibold uppercase tracking-widest">{settings?.store?.name || 'Próximamente'}</span>
      <h1 className="mt-5 text-4xl font-semibold">Estamos preparando nuestra tienda</h1>
      <p className="mt-5 text-lg leading-relaxed text-slate-600">Muy pronto podrás descubrir nuestros productos y comprar aquí.</p>
      <Link className="mt-10 inline-block text-sm underline underline-offset-4" to="/admin/login">Acceso de administración</Link>
    </div>
  </main>;
}
