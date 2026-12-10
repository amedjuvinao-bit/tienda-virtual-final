import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStoreBlueprint } from './create-store-blueprint.mjs';

const options = { name: 'nueva-tienda', database: 'nueva_tienda', apiOrigin: 'https://api.nueva.example', branch: 'release/1.0' };

test('el despliegue generado usa exclusivamente los servicios y la API de la nueva tienda', () => {
  const result = createStoreBlueprint(options);
  assert(!result.includes('rosa-boutique'));
  assert(result.includes('destination: https://api.nueva.example/api/*'));
  assert(result.includes('destination: https://api.nueva.example/uploads/*'));
  assert(result.includes('name: nueva-tienda-web'));
  assert(result.includes("value: 'fresh'"));
  assert(result.includes("value: 'nueva_tienda'"));
  assert.equal(result.match(/autoDeployTrigger: 'off'/g).length, 2);
  assert.equal(result.match(/branch: 'release\/1.0'/g).length, 2);
  assert(!/ADMIN_OWNER_PASSWORD|PRIVATE_KEY=|mongodb:\/\//.test(result));
});

test('rechaza orígenes anteriores, credenciales, rutas y entradas que puedan alterar el YAML', () => {
  for (const apiOrigin of ['https://rosa-boutique-api.onrender.com', 'https://rosa-boutique-web.onrender.com', 'https://user:pass@api.example', 'https://api.example/api', 'https://api.example?key=secret', 'http://api.example']) {
    assert.throws(() => createStoreBlueprint({ ...options, apiOrigin }));
  }
  assert.throws(() => createStoreBlueprint({ ...options, name: 'rosa-boutique' }));
  assert.throws(() => createStoreBlueprint({ ...options, branch: "main\nextra: value" }));
});
