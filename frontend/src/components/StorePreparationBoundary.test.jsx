import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import StorePreparationBoundary from './StorePreparationBoundary';
afterEach(cleanup);

function view(path, settings) {
  return render(<MemoryRouter initialEntries={[path]}><StorePreparationBoundary settings={settings}><p>Contenido de la aplicación</p></StorePreparationBoundary></MemoryRouter>);
}
it('una tienda nueva muestra preparación en portada, productos y checkout', () => {
  for (const path of ['/', '/producto/123', '/checkout']) {
    const rendered = view(path, { storefrontStatus: 'preparing', store: { name: 'Mi tienda' } });
    expect(screen.getByRole('heading', { name: /preparando nuestra tienda/ })).toBeInTheDocument();
    expect(screen.queryByText('Contenido de la aplicación')).not.toBeInTheDocument();
    rendered.unmount();
  }
});
it('permite acceso al panel y mantiene la tienda existente', () => {
  for (const [path, settings] of [['/admin/login', { storefrontStatus: 'preparing' }], ['/admin/configuracion/inicio', { storefrontStatus: 'preparing' }], ['/', {}]]) {
    const rendered = view(path, settings);
    expect(screen.getByText('Contenido de la aplicación')).toBeInTheDocument();
    rendered.unmount();
  }
});
