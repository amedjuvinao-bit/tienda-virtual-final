'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const testUri = process.env.SAAS_ORDERS_TEST_MONGO_URI;

test('Pedidos y Carritos administrativos separados por negocio', { skip: !testUri, timeout: 180_000 }, async t => {
  assert.match(testUri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/saas_orders_test_[a-zA-Z0-9_]+(?:\?|$)/);
  const match = /^(mongodb:\/\/[^/]+)\/([^?]+)(\?.*)?$/.exec(testUri);
  const prefix = `${match[2]}_${process.pid}_${Date.now()}`;
  const uri = suffix => `${match[1]}/${prefix}_${suffix}${match[3] || ''}`;
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true', SAAS_ORDERS_ENABLED: 'true',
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
    const audits = require('../middleware/adminAccessGate');
    for (let attempt = 0; audits.pendingAuditCount() && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    await mongoose.connection.dropDatabase();
    await registryConnection.dropDatabase(); await registryConnection.close();
    await mongoose.disconnect();
  });
  await applyRegistryIndexes(registryModels);
  assert.equal((await catalogIndexPlan()).ready, false);
  await applyCatalogIndexes();
  assert.equal((await catalogIndexPlan()).ready, true);

  async function identity(username, role = 'owner') {
    const user = new AdminUser({ username, email: `${username}@example.test`, role, active: true, status: 'active', emailVerified: true });
    await user.setPassword(`Pass-${randomUUID()}-9!`, { mustChangePassword: false }); await user.save();
    let token;
    await startAdminSession({ req: { headers: { 'user-agent': 'Tenant catalog test' }, ip: '127.0.0.1' },
      res: { cookie(name, value) { if (name.endsWith('admin_access')) token = value; } },
      tokenPayload: { role: 'admin', authType: 'db', adminUserId: String(user._id), username, tokenVersion: user.tokenVersion },
      adminUserId: user._id, username, tokenVersion: user.tokenVersion });
    return { id: String(user._id), token };
  }
  const actorA = await identity('catalog-owner-a', 'manager'), actorB = await identity('catalog-owner-b'), member = await identity('catalog-member');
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
  const gateway = createSaasGateway({ config: { enabled: true, catalogEnabled: true, customersEnabled: true, ordersEnabled: true, secret, serviceUrl: `http://127.0.0.1:${serviceServer.address().port}` } });
  const app = express(); app.use(gateway.boundary); app.use(express.json()); app.use('/api/saas', gateway.router);
  coreServer = await listen(app);
  async function request(actor, tenant, resource, method = 'GET', input, headers = {}, namespace = 'orders') {
    const response = await fetch(`http://127.0.0.1:${coreServer.address().port}/api/saas/tenants/${tenant.id}/${namespace}${resource}`, {
      method, headers: { authorization: `Bearer ${actor.token}`, ...(input !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(input !== undefined ? { body: JSON.stringify(input) } : {}) });
    const text = await response.text(); let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, data };
  }
  function expectStatus(response, status) { assert.equal(response.status, status, JSON.stringify(response.data)); return response.data; }
  const Order = require('../models/Order');
  const Event = require('../models/OrderEvent');
  const Note = require('../models/OrderNote');
  const Customer = require('../models/Customer');
  const Cart = require('../models/Cart');
  const Reservation = require('../models/InventoryReservation');
  const Idempotency = require('../models/IdempotencyKey');
  const Invoice = require('../models/ElectronicInvoice');
  let mainA, mainB, productA, productB, orderA, orderB, noteA, noteB;
  const scoped = (context, work) => runWithTenant(context, work);
  const catalog = (actor, tenant, resource, method, input) => request(actor, tenant, resource, method, input, {}, 'catalog');
  const requestId = randomUUID();
  const buyer = { name: 'Ana', lastname: 'Prueba', id: '1234567', emailOrPhone: 'ana@example.test', deliveryType: 'retiro' };
  const billing = { personType: 'natural', documentType: 'CC', documentNumber: '1234567', firstName: 'Ana', lastName: 'Prueba',
    email: 'ana@example.test', useSameAddress: false, address: 'Calle 1', countryCode: 'CO', department: 'Magdalena',
    departmentCode: '47', city: 'Santa Marta', municipalityCode: '47001' };
  const payload = (branchId, product, key = requestId, quantity = 2) => ({ branchId, requestId: key, customer: buyer, billing,
    items: [{ productId: String(product._id), quantity, price: 1 }] });

  await t.test('preparación y permisos respetan la pertenencia, no el propietario global', async () => {
    assert.equal(expectStatus(await request(actorA, tenantA, '/context'), 200).ordersReady, true);
    mainA = expectStatus(await request(actorA, tenantA, '/initialize', 'POST', {}), 201).mainBranch;
    mainB = expectStatus(await request(actorB, tenantB, '/initialize', 'POST', {}), 201).mainBranch;
    expectStatus(await request(member, tenantA, '/records/admin'), 403);
    expectStatus(await request(member, tenantA, '/carts'), 403);
    expectStatus(await request(actorA, tenantB, '/records/admin'), 403);
    await registryModels.Membership.create({ tenantId: tenantB.id, userId: actorA.id, role: 'admin' });
    const permissions = expectStatus(await request(actorA, tenantA, '/context'), 200).profile.permissions;
    assert(permissions.includes('orders:create')); assert(!permissions.includes('orders:refund')); assert(!permissions.includes('orders:confirm_manual_payment'));
  });
  await t.test('productos y existencias iniciales por negocio', async () => {
    const input = { title: 'Producto compartido', price: 25000, cost: 10000, stock: 12, sku: 'SKU-PEDIDO', category: 'General',
      description: 'Prueba', productType: 'physical', trackInventory: true, variantPreset: 'none', variantAxes: [], variants: [], active: true };
    expectStatus(await catalog(actorA, tenantA, '/products', 'POST', input), 201);
    expectStatus(await catalog(actorB, tenantB, '/products', 'POST', { ...input, price: 35000 }), 201);
    productA = await scoped(contextA, () => Product.findOne().lean());
    productB = await scoped(contextB, () => Product.findOne().lean());
  });
  await t.test('cotización autoritativa y rechazo de sede o producto ajeno sin crear órdenes', async () => {
    const quote = expectStatus(await request(actorA, tenantA, '/records/admin/manual/quote', 'POST', payload(mainA, productA)), 200);
    assert.equal(quote.pricing.items[0].price, 25000);
    for (const input of [payload(mainB, productA), payload(mainA, productB)]) {
      assert((await request(actorA, tenantA, '/records/admin/manual', 'POST', input)).status >= 400);
    }
    assert.equal(await scoped(contextA, () => Order.countDocuments()), 0);
    assert.equal(await scoped(contextA, () => Idempotency.countDocuments()), 0);
  });
  await t.test('mismo operador, requestId, numeración e identidad comercial independientes', async () => {
    orderA = expectStatus(await request(actorA, tenantA, '/records/admin/manual', 'POST', payload(mainA, productA)), 201).order;
    const repeat = expectStatus(await request(actorA, tenantA, '/records/admin/manual', 'POST', payload(mainA, productA)), 200);
    assert.equal(repeat.order._id, orderA._id); assert.equal(repeat.reused, true);
    orderB = expectStatus(await request(actorA, tenantB, '/records/admin/manual', 'POST', payload(mainB, productB)), 201).order;
    assert.notEqual(orderA._id, orderB._id); assert.equal(orderA.orderNumber, orderB.orderNumber);
    for (const context of [contextA, contextB]) {
      assert.equal(await scoped(context, () => Idempotency.countDocuments()), 1);
      assert.equal((await scoped(context, () => Stock.findOne().lean())).reservedStock, 2);
      assert.equal(await scoped(context, () => Customer.countDocuments()), 1);
    }
  });
  await t.test('concurrencia idempotente crea una sola orden y una sola reserva', async () => {
    const key = randomUUID(), input = payload(mainA, productA, key, 1);
    const responses = await Promise.all([request(actorA, tenantA, '/records/admin/manual', 'POST', input), request(actorA, tenantA, '/records/admin/manual', 'POST', input)]);
    assert(responses.every(r => [200, 201, 409].includes(r.status)), JSON.stringify(responses));
    assert.equal(await scoped(contextA, () => Order.countDocuments({ sessionId: `manual-${key}` })), 1);
    assert.equal(await scoped(contextA, () => Reservation.countDocuments({ sessionId: `manual-${key}` })), 1);
  });
  await t.test('una reserva sin existencias revierte pedido, cliente, contador e idempotencia', async () => {
    const before = await scoped(contextA, async () => ({ orders: await Order.countDocuments(), customers: await Customer.countDocuments(),
      counter: await require('../models/Counter').findById('orderNumber').lean(), stock: await Stock.findOne().lean() }));
    const key = randomUUID(), input = payload(mainA, productA, key, 200);
    input.customer = { ...buyer, id: '7654321', emailOrPhone: 'nuevo@example.test' };
    input.billing = { ...billing, documentNumber: '7654321', email: 'nuevo@example.test' };
    assert((await request(actorA, tenantA, '/records/admin/manual', 'POST', input)).status >= 400);
    assert.equal(await scoped(contextA, () => Order.countDocuments()), before.orders);
    assert.equal(await scoped(contextA, () => Customer.countDocuments()), before.customers);
    assert.equal(await scoped(contextA, () => Idempotency.countDocuments({ key: `manual:${actorA.id}:${key}` })), 0);
    assert.equal((await scoped(contextA, () => require('../models/Counter').findById('orderNumber').lean())).seq, before.counter.seq);
    assert.equal((await scoped(contextA, () => Stock.findOne().lean())).reservedStock, before.stock.reservedStock);
    expectStatus(await request(actorA, tenantA, '/records/admin/manual', 'POST', payload(mainA, productA, requestId, 3)), 409);
  });
  await t.test('listado, métricas, CSV, detalle y unión fiscal excluyen el otro negocio', async () => {
    await Invoice.collection.insertOne({ tenantId: tenantB.id, orderId: new mongoose.Types.ObjectId(orderA._id), status: 'accepted', cufe: 'FACTURA-PRIVADA-B' });
    const list = expectStatus(await request(actorA, tenantA, '/records/admin?populate=1&pagination=cursor&limit=1'), 200);
    assert.equal(list.total, 2); assert.equal(list.financialSummary.validatedInvoiceOrders, 0);
    assert(!JSON.stringify(list).includes(orderB._id)); assert(list.hasMore && list.nextCursor);
    const page2 = expectStatus(await request(actorA, tenantA, `/records/admin?pagination=cursor&limit=1&cursor=${list.nextCursor}`), 200);
    assert.notEqual(list.data[0]._id, page2.data[0]._id);
    const detail = expectStatus(await request(actorA, tenantA, `/records/${orderA._id}`), 200);
    assert(!JSON.stringify(detail).includes('FACTURA-PRIVADA-B'));
    expectStatus(await request(actorA, tenantA, `/records/${orderB._id}`), 404);
    await Invoice.collection.insertOne({ tenantId: tenantA.id, orderId: new mongoose.Types.ObjectId(orderA._id), status: 'accepted', cufe: 'FACTURA-PROPIA-A' });
    const own = expectStatus(await request(actorA, tenantA, '/records/admin?invoiceFilter=validated'), 200);
    assert.equal(own.financialSummary.validatedInvoiceOrders, 1);
    assert(own.data.some(row => row._id === orderA._id));
    assert(!JSON.stringify(own).includes('FACTURA-PRIVADA-B'));
    const selected = expectStatus(await request(actorA, tenantA, '/records/admin/export', 'POST', { ids: [orderA._id] }), 200);
    assert(selected.includes(orderA._id)); assert(!selected.includes(orderB._id));
    expectStatus(await request(actorA, tenantA, '/records/admin/export', 'POST', { ids: [orderA._id, orderB._id] }), 403);
  });
  await t.test('notas, historial, etiquetas y selección masiva preservan sus referencias', async () => {
    noteA = expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/notes`, 'POST', { text: 'Nota A' }), 201).note;
    noteB = expectStatus(await request(actorB, tenantB, `/records/${orderB._id}/notes`, 'POST', { text: 'Nota B privada' }), 201).note;
    const notes = expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/notes`), 200);
    assert.equal(notes.data.length, 1); assert.equal(notes.data[0].text, 'Nota A');
    expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/notes/${noteB._id}`, 'PATCH', { text: 'No autorizado' }), 404);
    expectStatus(await request(actorA, tenantA, `/records/${orderB._id}/notes`, 'POST', { text: 'No autorizado' }), 404);
    expectStatus(await request(actorA, tenantA, '/records/admin/bulk', 'POST', { ids: [orderA._id, orderB._id], action: { type: 'tags_add', value: ['filtrado'] } }), 403);
    expectStatus(await request(actorA, tenantA, '/records/admin/bulk', 'POST', { ids: [orderA._id], action: { type: 'tags_add', value: ['propio'] } }), 200);
    expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/printed`, 'PATCH', { printed: true }), 200);
    const timeline = expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/timeline`), 200);
    assert(timeline.data.length >= 3); assert(!JSON.stringify(timeline).includes(noteB._id));
    assert.equal((await scoped(contextB, () => Note.findById(noteB._id).lean())).text, 'Nota B privada');
  });
  await t.test('sincronización de cliente solo modifica la ficha del negocio', async () => {
    expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/customer-data`, 'PATCH', { customer: { address: 'Dirección A' }, syncCustomer: true }), 200);
    assert.equal((await scoped(contextA, () => Customer.findOne().lean())).address, 'Dirección A');
    assert.notEqual((await scoped(contextB, () => Customer.findOne().lean())).address, 'Dirección A');
  });
  await t.test('cancelación transaccional libera solo la reserva propia y no confirma pagos', async () => {
    expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/status`, 'PATCH', { status: 'paid' }), 409);
    expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/status`, 'PATCH', { status: 'processing' }), 200);
    const before = (await scoped(contextA, () => Stock.findOne().lean())).reservedStock;
    expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/status`, 'PATCH', { status: 'cancelled' }), 200);
    assert.equal((await scoped(contextA, () => Stock.findOne().lean())).reservedStock, before - 2);
    assert.equal((await scoped(contextB, () => Stock.findOne().lean())).reservedStock, 2);
  });
  await t.test('vencimiento explícito e idempotente se limita al negocio autorizado', async () => {
    for (const context of [contextA, contextB]) await scoped(context, () => Reservation.updateMany({ status: 'pending' }, { $set: { expiresAt: new Date(Date.now() - 1000) } }));
    expectStatus(await request(actorA, tenantA, '/reservations/expire', 'POST', {}), 200);
    assert.equal((await scoped(contextA, () => Stock.findOne().lean())).reservedStock, 0);
    assert.equal((await scoped(contextB, () => Stock.findOne().lean())).reservedStock, 2);
    assert.equal(expectStatus(await request(actorA, tenantA, '/reservations/expire', 'POST', {}), 200).expired, 0);
    assert.equal((await scoped(contextB, () => Order.findById(orderB._id).lean())).status, 'pending');
  });
  const sessionId = 'sesion-compartida', secretHash = 'a'.repeat(64);
  await t.test('carritos con la misma sesión, resúmenes y exportaciones quedan separados', async () => {
    for (const [context, product] of [[contextA, productA], [contextB, productB]]) await scoped(context, () => Cart.create({ sessionId, userName: context === contextA ? 'Comprador A' : 'Comprador B privado',
      userEmail: buyer.emailOrPhone, accessTokenHash: secretHash, items: [{ _id: product._id, title: product.title, price: product.price, qty: 1 }] }));
    const list = expectStatus(await request(actorA, tenantA, '/carts'), 200);
    assert.equal(list.total, 1); assert(!JSON.stringify(list).includes('Comprador B privado')); assert(!JSON.stringify(list).includes(secretHash));
    const summary = expectStatus(await request(actorA, tenantA, '/carts/summary'), 200); assert.equal(summary.cartsWithProducts, 1);
    const csv = expectStatus(await request(actorA, tenantA, '/carts/export'), 200); assert(csv.includes('Comprador A')); assert(!csv.includes('Comprador B privado'));
    await scoped(contextA, () => Cart.updateOne({ sessionId }, { $set: { convertedOrderId: orderB._id } }));
    const detail = expectStatus(await request(actorA, tenantA, `/carts/${sessionId}`), 200);
    assert.equal(detail.relatedOrder, null);
    await scoped(contextA, () => Cart.updateOne({ sessionId }, { $set: { convertedOrderId: null } }));
    assert.equal(detail.recovery.emailAvailable, false); assert(!JSON.stringify(detail).includes(secretHash));
  });
  await t.test('edición canónica, conflicto de versión y rechazo de producto ajeno en carrito', async () => {
    const first = expectStatus(await request(actorA, tenantA, `/carts/${sessionId}`), 200);
    const headers = { 'If-Match-Updated-At': first.version };
    const updated = expectStatus(await request(actorA, tenantA, `/carts/${sessionId}/items`, 'PATCH', { items: [{ productId: productA._id, qty: 2, price: 1 }] }, headers), 200);
    assert.equal(updated.cart.items[0].stored.price, 25000);
    expectStatus(await request(actorA, tenantA, `/carts/${sessionId}/notes`, 'POST', { text: 'Obsoleta' }, headers), 409);
    expectStatus(await request(actorA, tenantA, `/carts/${sessionId}/items`, 'PATCH', { items: [{ productId: productB._id, qty: 1 }] }, { 'If-Match-Updated-At': updated.cart.version }), 409);
    assert.equal((await scoped(contextB, () => Cart.findOne().lean())).items[0].qty, 1);
    const latest = expectStatus(await request(actorA, tenantA, `/carts/${sessionId}`), 200);
    const noted = expectStatus(await request(actorA, tenantA, `/carts/${sessionId}/notes`, 'POST', { text: 'Seguimiento propio' }, { 'If-Match-Updated-At': latest.version }), 200);
    assert.equal(noted.cart.adminNotes[0].text, 'Seguimiento propio');
    expectStatus(await request(actorA, tenantA, `/carts/${sessionId}`, 'DELETE', undefined, { 'If-Match-Updated-At': noted.cart.version }), 200);
    assert.equal(await scoped(contextA, () => Cart.countDocuments()), 0); assert.equal(await scoped(contextB, () => Cart.countDocuments()), 1);
  });
  await t.test('Clientes 360 abre pedidos propios pero no consulta posventa, crédito o envíos globales', async () => {
    const customer = await scoped(contextA, () => Customer.findOne().lean());
    const originals = ['PaymentAttempt', 'OrderReturn', 'OrderRefund', 'ShippingOperation', 'StoreCredit', 'StoreCreditUsage'].map(name => {
      const model = require(`../models/${name}`), find = model.find;
      model.find = () => { throw new Error(`Consulta global no permitida: ${name}`); };
      return { model, find };
    });
    try {
      const details = expectStatus(await request(actorA, tenantA, `/records/${customer._id}/360`, 'GET', undefined, {}, 'customers'), 200);
      assert.equal(details.access.orders, true); assert.equal(details.access.carts, true);
      for (const area of ['returns', 'shipping', 'storeCredit', 'payments', 'billing']) assert.equal(details.access[area], false);
      assert(!JSON.stringify(details).includes(orderB._id)); assert(!JSON.stringify(details).includes('Comprador B privado'));
    } finally { for (const { model, find } of originals) model.find = find; }
  });
  await t.test('pagos, documentos, recuperación externa y checkout fallan cerrados', async () => {
    for (const [resource, method] of [[`/records/${orderB._id}/payments/manual-confirmation`, 'POST'], [`/records/${orderA._id}/pdf`, 'GET'],
      [`/records/${orderA._id}/refund`, 'POST'], [`/records/${orderA._id}/fulfillment/logistics`, 'GET'],
      [`/carts/${sessionId}/recovery-link`, 'POST'], [`/carts/${sessionId}/recoveries`, 'POST'], ['/records', 'POST']]) {
      expectStatus(await request(actorA, tenantA, resource, method, method === 'POST' ? {} : undefined), 503);
    }
    expectStatus(await request(actorA, tenantA, '/records/admin/manual', 'POST', { ...payload(mainA, productA, randomUUID()), couponCode: 'AJENO' }), 400);
    expectStatus(await request(actorA, tenantA, '/reservations/expire', 'POST', { tenantId: tenantB.id }), 403);
    assert.equal((await catalogIndexPlan()).ready, true);
    const indexes = await Idempotency.collection.listIndexes().toArray();
    assert(indexes.some(index => index.unique && index.key.tenantId === 1 && index.key.key === 1));
    assert(indexes.some(index => index.expireAfterSeconds === 172800 && !index.key.tenantId));
  });
  await t.test('las uniones no autorizadas y datos sin negocio requieren revisión explícita', async () => {
    await assert.rejects(scoped(contextA, () => Order.aggregate([{ $lookup: { from: 'coupons', pipeline: [], as: 'extra' } }])), { code: 'TENANT_LOOKUP_UNSUPPORTED' });
    const old = await Invoice.collection.insertOne({ orderId: new mongoose.Types.ObjectId(), status: 'pending' });
    assert((await catalogIndexPlan()).unscoped.some(row => row.collection === Invoice.collection.name));
    await assert.rejects(applyCatalogIndexes(), /CATALOG_MIGRATION_REVIEW_REQUIRED/);
    await Invoice.collection.deleteOne({ _id: old.insertedId });
    assert.equal((await catalogIndexPlan()).ready, true);
    await registryModels.Membership.updateOne({ tenantId: tenantB.id, userId: actorA.id }, { $set: { status: 'suspended' } });
    expectStatus(await request(actorA, tenantB, '/records/admin'), 403);
  });
  await t.test('el backend real inicia Pedidos y bloquea las rutas globales y los demás módulos', async () => {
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
      const response = await fetch(`${root}/api/saas/tenants/${tenantB.id}/orders/records/admin`, { headers: { authorization: `Bearer ${actorB.token}` } });
      assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
      assert((await response.json()).data.some(row => row._id === orderB._id));
      for (const route of ['/api/admin/customers', '/api/admin/customer-follow-ups/queue', '/api/newsletter', '/api/orders', '/api/payments']) assert.equal((await fetch(`${root}${route}`)).status, 503, route);
      assert(!output.includes('Limpieza automática diaria iniciada'));
      assert.equal((await catalogIndexPlan()).ready, true);
    } finally {
      child.kill('SIGTERM'); const deadline = setTimeout(() => child.kill('SIGKILL'), 5000);
      try { assert.equal(await exited, 0, output); } finally { clearTimeout(deadline); }
    }
  });
});
