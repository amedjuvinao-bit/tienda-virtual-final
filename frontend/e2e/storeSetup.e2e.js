import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
process.env.VITE_API_BASE_URL = 'http://127.0.0.1:5217';
const require = createRequire(import.meta.url);
const { buildFreshStoreSettings } = require('../../backend/services/installation/defaults');
const { buildSetupResponse } = require('../../backend/services/storeSetupService');
const directory = process.env.STORE_SETUP_E2E_ARTIFACTS || '/tmp/store-setup-e2e';
await fs.mkdir(directory, { recursive: true });
const settings = { ...buildFreshStoreSettings(), storefrontStatus: 'preparing', admin: { theme: { preset: 'roseLuxuryLight' } } };
let progress = buildSetupResponse(settings, null);
const user = { id: 'owner-fixture', username: 'propietario', displayName: 'Propietario', role: 'admin', adminRole: 'owner', actualRole: 'owner', permissions: [], twoFactorSetupRequired: false };
const server = await createServer({ root, cacheDir: '/tmp/store-setup-vite-cache', define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('http://127.0.0.1:5217') }, server: { host: '127.0.0.1', port: 5217, strictPort: true, hmr: false } });
let browser, page;
const errors = [];
const consoleErrors = [];
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined, args: process.env.PLAYWRIGHT_EXECUTABLE_PATH ? ['--no-sandbox', '--disable-dev-shm-usage'] : [], headless: true });
  page = await browser.newPage();
  const writes = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const method = route.request().method();
    let data = { ok: true, items: [], alerts: [], reviews: [], rows: [], data: [] };
    let status = 200;
    if (url.pathname === '/api/site-settings') data = settings;
    else if (url.pathname === '/api/admin/auth/verify') data = { authenticated: true, user };
    else if (url.pathname === '/api/admin/store-setup') {
      if (method === 'PUT') {
        const input = route.request().postDataJSON();
        writes.push(input);
        if (input.revision !== progress.revision) { status = 409; data = { message: 'El avance cambió en otra sesión.' }; }
        else { progress = { ...progress, currentStep: input.currentStep, revision: progress.revision + 1 }; data = { ok: true, currentStep: progress.currentStep, revision: progress.revision }; }
      } else data = progress;
    } else if (url.pathname === '/api/admin/store-setup/open') {
      const input = route.request().postDataJSON();
      assert.equal(input.confirmOpen, true);
      assert.equal(input.revision, progress.revision);
      progress = { ...progress, storefrontStatus: 'open', revision: progress.revision + 1 };
      settings.storefrontStatus = 'open';
      data = progress;
    } else if (url.pathname === '/api/admin/store-settings') data = { ok: true, store: settings.store, revision: 0 };
    else if (url.pathname.startsWith('/api/geo/')) data = [];
    else if (url.pathname === '/api/backup-maintenance/status') data = { maintenance: false };
    const headers = { 'access-control-allow-origin': 'http://127.0.0.1:5217', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,x-session-id', 'access-control-allow-methods': 'GET,PUT,POST,OPTIONS' };
    return route.fulfill({ status: method === 'OPTIONS' ? 204 : status, headers, contentType: 'application/json', body: method === 'OPTIONS' ? '' : JSON.stringify(data) });
  });

  const results = [];
  for (const device of [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'tablet', width: 1024, height: 900 }, { name: 'mobile', width: 390, height: 844 }, { name: 'compact', width: 320, height: 800 }]) {
    await page.setViewportSize(device);
    await page.goto('http://127.0.0.1:5217/admin/configuracion/inicio');
    await page.getByRole('heading', { name: 'Prepara tu tienda' }).waitFor();
    await page.getByText('0 de 6 pasos completos').waitFor();
    const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(horizontalOverflow, false, `${device.name}: desbordamiento horizontal`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${directory}/${device.name}.png`, fullPage: true });
    results.push({ device: device.name, horizontalOverflow, sixSteps: await page.getByRole('navigation', { name: 'Pasos de configuración' }).locator('li').count() === 6 });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: /Correo.*Pendiente/ }).click();
  await page.getByRole('heading', { name: 'Correo', exact: true }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Correo', exact: true }).waitFor();
  assert.equal(progress.currentStep, 'correo');
  await page.getByRole('button', { name: /Empresa.*Pendiente/ }).click();
  await page.getByRole('button', { name: 'Configurar mi empresa' }).click();
  await page.getByTestId('store-step-identity').waitFor();
  await page.getByRole('link', { name: /Continuar configuración/ }).click();
  await page.getByRole('heading', { name: 'Prepara tu tienda' }).waitFor();
  await page.getByText('0 de 6 pasos completos').waitFor();
  await page.goto('http://127.0.0.1:5217/checkout');
  await page.getByRole('heading', { name: 'Estamos preparando nuestra tienda' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /pagar|comprar/i }).count(), 0);
  progress = { ...progress, completed: 6, configurationComplete: true, steps: progress.steps.map(step => ({ ...step, status: 'complete', checks: step.checks.map(check => ({ ...check, ready: true })) })) };
  await page.goto('http://127.0.0.1:5217/admin/configuracion/inicio');
  const openButton = page.getByRole('button', { name: 'Abrir mi tienda' });
  await openButton.waitFor();
  assert.equal(await openButton.isDisabled(), true);
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, `apertura ${width}: desbordamiento horizontal`);
  }
  await page.getByRole('checkbox').check();
  await openButton.click();
  await page.getByRole('heading', { name: 'Tu tienda está abierta' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Tu tienda está abierta' }).waitFor();
  await page.getByRole('link', { name: 'Ver mi tienda' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Abrir mi tienda' }).count(), 0);
  await page.screenshot({ path: `${directory}/opened-mobile.png`, fullPage: true });
  assert.equal(errors.length, 0, errors.join('\n'));
  assert(writes.length >= 3);
  assert(writes.every(item => Object.keys(item).every(key => ['currentStep', 'revision'].includes(key))));
  const result = { results, resumedAfterReload: true, existingCompanyModule: true, preparationAtCheckout: true, explicitOwnerOpening: true, openingRetainedAfterReload: true, browserErrors: errors, consoleErrors, progressWrites: writes.length };
  await fs.writeFile(`${directory}/result.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} catch (error) {
  if (page) {
    await page.screenshot({ path: `${directory}/failure.png`, fullPage: true }).catch(() => {});
    console.error(JSON.stringify({ url: page.url(), body: (await page.locator('body').innerText().catch(() => '')).slice(0,1800), errors, consoleErrors: consoleErrors.slice(0,12) }));
  }
  throw error;
} finally { await browser?.close(); await server.close(); }
