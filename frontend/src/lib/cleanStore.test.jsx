import React from 'react';
import { createRequire } from 'node:module';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { buildThemeFromServer } from '../admin/appearance/appearanceModel';
import { normalizeComplementosSection } from '../admin/appearance/sections/complementos/complementosSectionHelpers';
import { isStorefrontSectionVisible } from './storefrontSectionVisibility';
import { storySectionOrder } from './storefrontStoryConfig';
import FooterSection from '../components/FooterSection';

const require = createRequire(import.meta.url);
const { buildFreshStoreSettings } = require('../../../backend/services/installation/defaults.js');
afterEach(cleanup);

it('el primer guardado de Apariencia conserva el perfil vacío y las secciones desactivadas', () => {
  const original = buildFreshStoreSettings();
  const edited = buildThemeFromServer(original.theme);
  expect(edited.contentProfile).toBe('clean');
  expect(edited.sections.every(section => !section.enabled)).toBe(true);
  expect(storySectionOrder(edited.sections).filter(id => isStorefrontSectionVisible(edited, id))).toEqual([]);
  expect(edited.banner.slides).toEqual([]);
  expect(edited.logo.light).toBe('');
});

it('una sección ausente o un complemento sin imagen no introduce contenido de la tienda anterior', () => {
  const theme = { contentProfile: 'clean', sections: [] };
  expect(storySectionOrder([]).filter(id => isStorefrontSectionVisible(theme, id))).toEqual([]);
  const raw = buildFreshStoreSettings().theme.sections.find(section => section.id === 'complementos');
  const normalized = normalizeComplementosSection({ ...raw, enabled: true });
  expect(normalized.config.imageSrc).toBe('');
  expect(normalized.config.mobileImageSrc).toBe('');
  expect(isStorefrontSectionVisible({ ...theme, sections: [normalized] }, 'complementos')).toBe(false);
  const configured = { ...normalized, config: { ...normalized.config, imageSrc: '/uploads/propia.webp' } };
  expect(isStorefrontSectionVisible({ ...theme, sections: [configured] }, 'complementos')).toBe(true);
});

it.each(['classic', 'editorial'])('el footer %s respeta la identidad nueva y el estado desactivado', layout => {
  const theme = buildFreshStoreSettings().theme;
  theme.footer.layout = layout;
  const store = { name: 'Mi nueva tienda' };
  const view = render(<MemoryRouter><FooterSection theme={theme} store={store}/></MemoryRouter>);
  expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
  theme.footer = { ...theme.footer, enabled: true };
  view.rerender(<MemoryRouter><FooterSection theme={theme} store={store} preview/></MemoryRouter>);
  const footer = screen.getByRole('contentinfo');
  expect(footer.textContent).not.toMatch(/rosa boutique/i);
  expect(footer.querySelector('img[src="/LOGO1.png"]')).toBeNull();
  expect(footer.textContent).toContain('Mi nueva tienda');
});
