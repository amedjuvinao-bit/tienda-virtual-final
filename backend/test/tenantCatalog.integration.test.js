'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const testUri = process.env.SAAS_CATALOG_TEST_MONGO_URI;

test('Productos e inventario separados por negocio con sesiones, HTTP y transacciones reales', { skip: !testUri, timeout: 180_000 }, async t => {
  assert.match(testUri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/saas_catalog_test_[a-zA-Z0-9_]+(?:\?|$)/);
  const match = /^(mongodb:\/\/[^/]+)\/([^?]+)(\?.*)?$/.exec(testUri);
  const prefix = `${match[2]}_${process.pid}_${Date.now()}`;
  const uri = suffix => `${match[1]}/${prefix}_${suffix}${match[3] || ''}`;
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true',
    JWT_SECRET: randomBytes(48).toString('hex'), ADMIN_2FA_REQUIRED_ROLES: 'none', LEGACY_ADMIN_AUTH_ENABLED: 'false', MONGO_URI: uri('commerce') });
  const mongoose = require('mongoose');
  mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
  const express = require('express');
  const { createRegistryModels } = require('../../services/saas/src/models');
  const { createRegistryService } = require('../../services/saas/src/registryService');
  const { applyRegistryIndexes } = require('../../services/saas/src/indexes');
  const { createSaasApp } = require('../../services/saas/src/app');
  const { createSaasGateway } = require('../saas/createSaasGateway');
  const { catalogIndexPlan, applyCatalogIndexes } = require('../saas/catalog/catalogIndexes');
  const { runWithTenant } = require('../saas/catalog/tenantPersistence');
  const { createTenantContext } = require('../../shared/saas/tenantContext.cjs');
  const Product = require('../models/Product');
  const Stock = require('../models/InventoryStock');
  const Movement = require('../models/InventoryMovement');
  const Audit = require('../models/TenantCatalogAuditLog');
  const State = require('../models/TenantCatalogState');
  const Branch = require('../models/Branch');
  const AdminUser = require('../models/AdminUser');
  const { startAdminSession } = require('../security/adminSessionService');
  await mongoose.connect(uri('commerce'), { autoIndex: false, autoCreate: false });
  const registryConnection = await mongoose.createConnection(uri('registry'), { autoIndex: false, autoCreate: false }).asPromise();
  const registryModels = createRegistryModels(registryConnection);
  const registry = createRegistryService({ connection: registryConnection, ...registryModels });
  let serviceServer, coreServer;
  t.after(async () => {
    for (const server of [coreServer, serviceServer]) if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await registryConnection.dropDatabase(); await registryConnection.close();
    await mongoose.disconnect();
  });
  await applyRegistryIndexes(registryModels);
  assert.equal((await catalogIndexPlan()).ready, false);
  await applyCatalogIndexes();
  assert.equal((await catalogIndexPlan()).ready, true);

  async function identity(username) {
    const user = new AdminUser({ username, email: `${username}@example.test`, role: 'owner', active: true, status: 'active', emailVerified: true });
    await user.setPassword(`Pass-${randomUUID()}-9!`, { mustChangePassword: false }); await user.save();
    let token;
    await startAdminSession({ req: { headers: { 'user-agent': 'Tenant catalog test' }, ip: '127.0.0.1' },
      res: { cookie(name, value) { if (name.endsWith('admin_access')) token = value; } },
      tokenPayload: { role: 'admin', authType: 'db', adminUserId: String(user._id), username, tokenVersion: user.tokenVersion },
      adminUserId: user._id, username, tokenVersion: user.tokenVersion });
    return { id: String(user._id), token };
  }
  const actorA = await identity('catalog-owner-a'), actorB = await identity('catalog-owner-b'), member = await identity('catalog-member');
  const tenantA = (await registry.registerTenant(actorA.id, { name: 'Negocio A', slug: 'catalog-a' })).tenant;
  const tenantB = (await registry.registerTenant(actorB.id, { name: 'Negocio B', slug: 'catalog-b' })).tenant;
  await registryModels.Membership.create({ tenantId: tenantA.id, userId: member.id, role: 'member' });
  async function ctx(actor, tenant) {
    const result = await registry.getTenantContext(actor.id, tenant.id);
    return createTenantContext({ tenantId: tenant.id, userId: actor.id, membershipId: result.membership.id, role: result.membership.role });
  }
  const contextA = await ctx(actorA, tenantA), contextB = await ctx(actorB, tenantB);
  const secret = randomBytes(48).toString('hex');
  async function listen(app) { return new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); }); }
  serviceServer = await listen(createSaasApp({ registry, secret }));
  const gateway = createSaasGateway({ config: { enabled: true, catalogEnabled: true, secret, serviceUrl: `http://127.0.0.1:${serviceServer.address().port}` } });
  const app = express(); app.use(gateway.boundary); app.use(express.json()); app.use('/api/saas', gateway.router);
  coreServer = await listen(app);
  async function request(actor, tenant, resource, method = 'GET', input) {
    const response = await fetch(`http://127.0.0.1:${coreServer.address().port}/api/saas/tenants/${tenant.id}/catalog${resource}`, {
      method, headers: { authorization: `Bearer ${actor.token}`, ...(input !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(input !== undefined ? { body: JSON.stringify(input) } : {}) });
    const text = await response.text(); let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  }
  function expectStatus(response, status) { assert.equal(response.status, status, JSON.stringify(response.data)); return response.data; }
  let mainA, mainB, productA, productB;
  const productInput = { title: 'Producto compartido', price: 25000, cost: 10000, stock: 10, sku: 'SKU-COMPARTIDO', barcode: 'CODIGO-COMPARTIDO',
    category: 'General', description: 'Producto de prueba', productType: 'physical', trackInventory: true,
    variantPreset: 'none', variantAxes: [], variants: [], image: 'https://images.example.test/product.jpg', active: true };

  await t.test('preparación explícita, atómica e idempotente con una sede propia por negocio', async () => {
    assert.equal((await request(actorA, tenantA, '/context')).data.catalogReady, false);
    expectStatus(await request(member, tenantA, '/initialize', 'POST', {}), 403);
    mainA = expectStatus(await request(actorA, tenantA, '/initialize', 'POST', {}), 201).mainBranch;
    mainB = expectStatus(await request(actorB, tenantB, '/initialize', 'POST', {}), 201).mainBranch;
    assert.notEqual(mainA, mainB);
    expectStatus(await request(actorA, tenantA, '/initialize', 'POST', {}), 200);
    assert.equal(await runWithTenant(contextA, () => State.countDocuments()), 1);
    assert.equal(await runWithTenant(contextA, () => Branch.countDocuments()), 1);
  });
  await t.test('el mismo SKU, código de barras y slug pueden existir en dos negocios', async () => {
    expectStatus(await request(actorA, tenantA, '/products', 'POST', productInput), 201);
    expectStatus(await request(actorB, tenantB, '/products', 'POST', productInput), 201);
    productA = await runWithTenant(contextA, () => Product.findOne({ sku: productInput.sku }).lean());
    productB = await runWithTenant(contextB, () => Product.findOne({ sku: productInput.sku }).lean());
    assert(productA && productB); assert.notEqual(String(productA._id), String(productB._id));
    assert.equal(productA.slug, productB.slug); assert.equal(productA.tenantId, tenantA.id); assert.equal(productB.tenantId, tenantB.id);
    assert.equal(await runWithTenant(contextA, () => Stock.countDocuments()), 1);
    assert.equal(await runWithTenant(contextB, () => Stock.countDocuments()), 1);
  });
  await t.test('listados, detalle, filtros e inventario no cruzan negocios', async () => {
    const a = expectStatus(await request(actorA, tenantA, '/products/admin/list'), 200);
    assert.deepEqual(a.products.map(row => row._id), [String(productA._id)]); assert.equal(a.products[0].inventorySummary.stock, 10);
    expectStatus(await request(actorA, tenantA, `/products/admin/${productB._id}`), 404);
    expectStatus(await request(actorB, tenantB, `/products/${productA._id}`), 404);
    expectStatus(await request(actorA, tenantB, '/products/admin/list'), 403);
    const stock = expectStatus(await request(actorA, tenantA, '/inventory/stock'), 200);
    assert(!JSON.stringify(stock).includes(String(productB._id))); assert(!JSON.stringify(stock).includes(mainB));
  });
  await t.test('un miembro no hereda los permisos de su identidad global de propietario', async () => {
    const profile = expectStatus(await request(member, tenantA, '/context'), 200).profile;
    assert.equal(profile.adminRole, 'member'); assert(!profile.permissions.includes('products:create'));
    expectStatus(await request(member, tenantA, '/products', 'POST', { ...productInput, sku: 'DENIED' }), 403);
    expectStatus(await request(member, tenantA, `/products/${productA._id}`, 'PUT', { title: 'No autorizado' }), 403);
    expectStatus(await request(member, tenantA, '/inventory/movements', 'POST', { type: 'adjustment_in', product: productA._id, branchTo: mainA, quantity: 1 }), 403);
    expectStatus(await request(member, tenantA, '/products/admin/list'), 200);
  });
  await t.test('ni la edición ni las variantes de otro negocio pueden alterarse', async () => {
    expectStatus(await request(actorA, tenantA, `/products/${productB._id}`, 'PUT', { title: 'Intento ajeno', price: 100 }), 404);
    expectStatus(await request(actorA, tenantA, `/variants/${productB._id}`), 404);
    assert.equal((await runWithTenant(contextB, () => Product.findById(productB._id).lean())).title, productInput.title);
  });
  await t.test('sede y producto ajenos no pueden usarse en un movimiento', async () => {
    for (const input of [{ product: productB._id, branchTo: mainA }, { product: productA._id, branchTo: mainB }]) {
      const result = await request(actorA, tenantA, '/inventory/movements', 'POST', { type: 'adjustment_in', quantity: 2, reason: 'Prueba', ...input });
      assert(result.status >= 400, JSON.stringify(result));
    }
    assert.equal((await runWithTenant(contextB, () => Stock.findOne().lean())).stock, 10);
  });
  await t.test('los movimientos reales ajustan solo el stock propio y mantienen cantidades válidas', async () => {
    expectStatus(await request(actorA, tenantA, '/inventory/movements', 'POST', { type: 'adjustment_in', quantity: 3,
      product: productA._id, branchTo: mainA, reason: 'Conteo físico', postNow: true }), 201);
    assert.equal((await runWithTenant(contextA, () => Stock.findOne().lean())).stock, 13);
    assert.equal((await runWithTenant(contextB, () => Stock.findOne().lean())).stock, 10);
    const rejected = await request(actorA, tenantA, '/inventory/movements', 'POST', { type: 'adjustment_out', quantity: 100,
      product: productA._id, branchFrom: mainA, reason: 'Sin stock suficiente', postNow: true });
    assert(rejected.status >= 400); assert.equal((await runWithTenant(contextA, () => Stock.findOne().lean())).stock, 13);
  });
  await t.test('aprobaciones y traslados conservan su negocio y no duplican existencias', async () => {
    const warehouseA = expectStatus(await request(actorA, tenantA, '/branches', 'POST', { name: 'Bodega A', code: 'BODEGA', type: 'warehouse' }), 201).data;
    expectStatus(await request(actorB, tenantB, '/branches', 'POST', { name: 'Bodega B', code: 'BODEGA', type: 'warehouse' }), 201);
    const draft = expectStatus(await request(actorA, tenantA, '/inventory/movements', 'POST', {
      type: 'adjustment_in', product: productA._id, branchTo: mainA, quantity: 2, reason: 'Conteo por aprobar', postNow: false }), 201).data;
    expectStatus(await request(member, tenantA, `/inventory/movements/${draft._id}/approve`, 'POST', {}), 403);
    assert((await request(actorB, tenantB, `/inventory/movements/${draft._id}/approve`, 'POST', {})).status >= 400);
    expectStatus(await request(actorA, tenantA, `/inventory/movements/${draft._id}/approve`, 'POST', {}), 200);
    const before = (await runWithTenant(contextA, () => Stock.findOne({ branch: mainA }).lean())).stock;
    await request(actorA, tenantA, `/inventory/movements/${draft._id}/approve`, 'POST', {});
    assert.equal((await runWithTenant(contextA, () => Stock.findOne({ branch: mainA }).lean())).stock, before);
    expectStatus(await request(actorA, tenantA, '/inventory/movements', 'POST', { type: 'transfer', product: productA._id,
      branchFrom: mainA, branchTo: warehouseA._id, quantity: 3, reason: 'Traslado propio', postNow: true }), 201);
    assert.equal((await runWithTenant(contextA, () => Stock.find().lean())).reduce((total, row) => total + row.stock, 0), before);
    assert.equal((await runWithTenant(contextB, () => Stock.findOne().lean())).stock, 10);
  });
  await t.test('categorías y colecciones validan pertenencia y renombrado de sus referencias', async () => {
    expectStatus(await request(actorA, tenantA, '/products/admin/taxonomy', 'POST', { name: 'Clasificación común', kind: 'category' }), 201);
    expectStatus(await request(actorB, tenantB, '/products/admin/taxonomy', 'POST', { name: 'Clasificación común', kind: 'category' }), 201);
    const Taxonomy = require('../models/ProductTaxonomy');
    const rowA = await runWithTenant(contextA, () => Taxonomy.findOne({ name: 'Clasificación común' }).lean());
    const rowB = await runWithTenant(contextB, () => Taxonomy.findOne({ name: 'Clasificación común' }).lean());
    assert(rowA && rowB);
    assert((await request(actorA, tenantA, '/products/admin/taxonomy', 'POST', { name: 'Subcategoría ajena', kind: 'category', parent: rowB._id })).status >= 400);
    assert(!JSON.stringify(expectStatus(await request(actorA, tenantA, '/products/admin/taxonomy'), 200)).includes(String(rowB._id)));
    for (const [context, product] of [[contextA, productA], [contextB, productB]]) {
      await runWithTenant(context, () => Product.updateOne({ _id: product._id }, { $set: { category: rowB.name, categories: [rowB.name] } }));
      await runWithTenant(context, () => Stock.updateMany({ product: product._id }, { $set: { 'productSnapshot.category': rowB.name } }));
    }
    expectStatus(await request(actorA, tenantA, `/products/admin/taxonomy/${rowA._id}`, 'PUT', { name: 'Categoría renombrada' }), 200);
    assert.equal((await runWithTenant(contextA, () => Product.findById(productA._id).lean())).category, 'Categoría renombrada');
    assert.equal((await runWithTenant(contextB, () => Product.findById(productB._id).lean())).category, rowB.name);
    assert((await runWithTenant(contextA, () => Stock.find().lean())).every(row => row.productSnapshot.category === 'Categoría renombrada'));
    assert.equal((await runWithTenant(contextB, () => Stock.findOne().lean())).productSnapshot.category, rowB.name);
  });
  await t.test('contadores, concurrencia y agregados no usan existencias de otro negocio', async () => {
    const Counter = require('../models/Counter');
    const countersA = await runWithTenant(contextA, () => Counter.find().lean()), countersB = await runWithTenant(contextB, () => Counter.find().lean());
    assert(countersA.length && countersB.length);
    assert(countersA.every(row => row._id.startsWith(`${tenantA.id}::`))); assert(countersB.every(row => row._id.startsWith(`${tenantB.id}::`)));
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => request(i % 2 ? actorA : actorB, i % 2 ? tenantA : tenantB, '/products/admin/list')));
    for (let i = 0; i < results.length; i++) assert.deepEqual(expectStatus(results[i], 200).products.map(row => row._id), [String(i % 2 ? productA._id : productB._id)]);
    const before = expectStatus(await request(actorA, tenantA, '/products/admin/list'), 200).products[0].inventorySummary.stock;
    const corrupt = await Stock.collection.insertOne({ tenantId: tenantB.id, product: productA._id, branch: new mongoose.Types.ObjectId(mainB), stock: 999, availableStock: 999, active: true });
    assert.equal(expectStatus(await request(actorA, tenantA, '/products/admin/list'), 200).products[0].inventorySummary.stock, before);
    await Stock.collection.deleteOne({ _id: corrupt.insertedId });
    expectStatus(await request(actorA, tenantA, '/products', 'POST', productInput), 409);
  });
  await t.test('un fallo de preparación revierte sede, configuración y estado', async () => {
    const tenantC = (await registry.registerTenant(actorA.id, { name: 'Negocio C', slug: 'catalog-c' })).tenant;
    const contextC = await ctx(actorA, tenantC), original = State.create;
    State.create = async () => { throw new Error('Fallo simulado de estado'); };
    try { expectStatus(await request(actorA, tenantC, '/initialize', 'POST', {}), 503); } finally { State.create = original; }
    assert.equal(await runWithTenant(contextC, () => Branch.countDocuments()), 0);
    assert.equal(await runWithTenant(contextC, () => require('../models/SiteSettings').countDocuments()), 0);
    expectStatus(await request(actorA, tenantC, '/initialize', 'POST', {}), 201);
  });
  await t.test('consultas, documentos, operaciones masivas y agregados exigen contexto', async () => {
    for (const operation of [() => Product.find(), () => Stock.countDocuments(), () => Movement.aggregate([{ $match: {} }])])
      await assert.rejects(async () => await operation(), { code: 'TENANT_CONTEXT_REQUIRED' });
    const doc = await runWithTenant(contextA, () => Product.findById(productA._id)); doc.title = 'No transferir';
    await assert.rejects(runWithTenant(contextB, () => doc.save()), { code: 'TENANT_SCOPE_OVERRIDE' });
    const freshB = await runWithTenant(contextB, () => Product.findById(productB._id).lean());
    const forged = Product.hydrate({ ...freshB, tenantId: tenantA.id }); forged.title = 'No sobrescribir por id';
    await assert.rejects(runWithTenant(contextA, () => forged.save()), error => ['VersionError', 'DocumentNotFoundError'].includes(error.name));
    assert.equal((await runWithTenant(contextA, () => Product.deleteOne({ _id: productB._id }))).deletedCount, 0);
    await runWithTenant(contextA, () => Product.bulkWrite([{ updateOne: { filter: { _id: productB._id }, update: { $set: { title: 'No transferir' } } } }]));
    assert.equal((await runWithTenant(contextB, () => Product.findById(productB._id).lean())).title, productInput.title);
    await assert.rejects(runWithTenant(contextA, () => Product.aggregate([{ $unionWith: 'products' }])), { code: 'TENANT_PIPELINE_UNSUPPORTED' });
    await assert.rejects(runWithTenant(contextA, () => Product.estimatedDocumentCount()), { code: 'TENANT_OPERATION_UNSUPPORTED' });
    await assert.rejects(runWithTenant(contextA, () => Product.updateOne({ _id: productA._id }, [{ $replaceWith: { title: 'No permitido' } }], { updatePipeline: true })), { code: 'TENANT_UPDATE_UNSUPPORTED' });
    await assert.rejects(runWithTenant(contextA, () => Product.updateOne({ _id: productA._id }, [{ $set: { tenantId: tenantB.id } }], { updatePipeline: true })), { code: 'TENANT_SCOPE_OVERRIDE' });
  });
  await t.test('el backend real arranca con índices revisados y mantiene cerrados otros módulos', async () => {
    const { spawn } = require('node:child_process'); const path = require('node:path'); const net = require('node:net');
    const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
    const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
    const child = spawn(process.execPath, ['backend/index.js'], { cwd: path.resolve(__dirname, '../..'),
      env: { ...process.env, PORT: String(port), SAAS_SERVICE_URL: `http://127.0.0.1:${serviceServer.address().port}`, SAAS_SERVICE_SECRET: secret,
        MONGODB_URI: '', MONGO_URL: '', DATABASE_URL: '', STORE_INSTANCE_MODE: 'legacy' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
    const exited = new Promise(resolve => child.once('exit', resolve)), root = `http://127.0.0.1:${port}`;
    try {
      let ready = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null) assert.fail(`Arranque fallido: ${output}`);
        try { ready = (await fetch(`${root}/healthz`, { signal: AbortSignal.timeout(300) })).status === 200; } catch {}
        if (ready) break; await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(ready, true, output);
      const response = await fetch(`${root}/api/saas/tenants/${tenantA.id}/catalog/products/admin/list`, { headers: { authorization: `Bearer ${actorA.token}` } });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      assert.deepEqual((await response.json()).products.map(row => row._id), [String(productA._id)]);
      for (const route of ['/api/products', '/api/admin/inventory/stock', '/api/orders', '/api/site-settings', '/api/shipping/webhooks/envia', '/uploads/file.jpg'])
        assert.equal((await fetch(`${root}${route}`)).status, 503, route);
      assert(!output.includes('Limpieza automática diaria iniciada')); assert(!output.includes('Worker de outbox postcommit de órdenes iniciado'));
      assert.equal((await catalogIndexPlan()).ready, true);
    } finally {
      child.kill('SIGTERM'); const deadline = setTimeout(() => child.kill('SIGKILL'), 5000);
      try { assert.equal(await exited, 0, output); } finally { clearTimeout(deadline); }
    }
  });
  await t.test('la auditoría conserva su negocio y el plan de índices rechaza datos sin migrar', async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
    const logs = await runWithTenant(contextA, () => Audit.find().lean());
    assert(logs.length > 0); assert(logs.every(row => row.tenantId === tenantA.id));
    const IdentityAudit = require('../models/AdminAuditLog');
    await IdentityAudit.create({ action: '2fa_test', permission: 'seguridad:2fa', module: 'seguridad', method: 'POST', path: '/api/admin/auth/2fa/confirm', success: true, statusCode: 200 });
    assert.equal(await IdentityAudit.countDocuments(), 1);
    assert.equal(await runWithTenant(contextB, () => Audit.countDocuments({ _id: logs[0]._id })), 0);
    const Reservation = require('../models/InventoryReservation');
    const optional = await Reservation.collection.insertMany([{ tenantId: tenantA.id }, { tenantId: tenantA.id }]);
    await Reservation.collection.deleteMany({ _id: { $in: Object.values(optional.insertedIds) } });
    const { insertedId } = await Product.collection.insertOne({ title: 'Registro heredado' });
    assert((await catalogIndexPlan()).unscoped.some(row => row.collection === 'products' && row.count === 1));
    await assert.rejects(applyCatalogIndexes(), /CATALOG_MIGRATION_REVIEW_REQUIRED/);
    await Product.collection.deleteOne({ _id: insertedId }); assert.equal((await catalogIndexPlan()).ready, true);
    await Product.collection.createIndex({ obsoleteUnique: 1 }, { name: 'obsolete_global_unique', unique: true, sparse: true });
    assert((await catalogIndexPlan()).unsafeUnique.some(index => index.name === 'obsolete_global_unique'));
    await assert.rejects(applyCatalogIndexes(), /CATALOG_MIGRATION_REVIEW_REQUIRED/);
    await Product.collection.dropIndex('obsolete_global_unique');
  });
});
