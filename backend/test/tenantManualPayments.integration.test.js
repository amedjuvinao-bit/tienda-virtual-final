'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const testUri = process.env.SAAS_MANUAL_PAYMENTS_TEST_MONGO_URI;

test('Confirmación manual transaccional por negocio', { skip: !testUri, timeout: 180_000 }, async t => {
  assert.match(testUri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/saas_manual_payments_test_[a-zA-Z0-9_]+(?:\?|$)/);
  const match = /^(mongodb:\/\/[^/]+)\/([^?]+)(\?.*)?$/.exec(testUri);
  const prefix = `${match[2]}_${process.pid}_${Date.now()}`;
  const uri = suffix => `${match[1]}/${prefix}_${suffix}${match[3] || ''}`;
  Object.assign(process.env, { NODE_ENV: 'test', SAAS_ENABLED: 'true', SAAS_CATALOG_ENABLED: 'true', SAAS_CUSTOMERS_ENABLED: 'true', SAAS_ORDERS_ENABLED: 'true', SAAS_FINANCE_ENABLED: 'true', SAAS_MANUAL_PAYMENTS_ENABLED: 'true',
    BILLING_ENCRYPTION_KEY: randomBytes(48).toString('hex'), JWT_SECRET: randomBytes(48).toString('hex'), ADMIN_2FA_REQUIRED_ROLES: 'none', LEGACY_ADMIN_AUTH_ENABLED: 'false', MONGO_URI: uri('commerce') });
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
  const gateway = createSaasGateway({ config: { enabled: true, catalogEnabled: true, customersEnabled: true, ordersEnabled: true, financeEnabled: true, manualPaymentsEnabled: true, secret, serviceUrl: `http://127.0.0.1:${serviceServer.address().port}` } });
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
  let mainA, mainB, productA, productB, orderA, orderB;
  const scoped = (context, work) => runWithTenant(context, work);
  const catalog = (actor, tenant, resource, method, input) => request(actor, tenant, resource, method, input, {}, 'catalog');
  const requestId = randomUUID();
  const buyer = { name: 'Ana', lastname: 'Prueba', id: '1234567', emailOrPhone: 'ana@example.test', deliveryType: 'retiro' };
  const billing = { personType: 'natural', documentType: 'CC', documentNumber: '1234567', firstName: 'Ana', lastName: 'Prueba',
    email: 'ana@example.test', useSameAddress: false, address: 'Calle 1', countryCode: 'CO', department: 'Magdalena',
    departmentCode: '47', city: 'Santa Marta', municipalityCode: '47001' };
  const payload = (branchId, product, key = requestId, quantity = 2) => ({ branchId, requestId: key, customer: buyer, billing,
    items: [{ productId: String(product._id), quantity, price: 1 }] });

  const Evidence = require('../models/ManualPaymentConfirmation');
  const Confirmation = require('../services/manualPaymentConfirmationService');
  const calls = [], originalFetch = global.fetch;
  global.fetch = (...args) => { const url = String(args[0]); calls.push(url); if (!url.startsWith('http://127.0.0.1:')) throw new Error('EXTERNAL_PROVIDER_MUST_NOT_RUN'); return originalFetch(...args); };
  t.after(() => { global.fetch = originalFetch; });
  const newOrder = async (actor = actorA, tenant = tenantA, branch = mainA, product = productA, quantity = 1) => {
    const created = expectStatus(await request(actor, tenant, '/records/admin/manual', 'POST', payload(branch, product, randomUUID(), quantity)), 201).order;
    return expectStatus(await request(actor, tenant, `/records/${created._id}`), 200);
  };
  const paymentFor = (order, reference = 'RECIBO-' + randomUUID()) => ({ method: 'transfer', reference, amount: order.payment.amount, currency: order.payment.currency, reason: 'Comprobante bancario revisado por el administrador.' });
  const confirm = (actor, tenant, order, payment) => request(actor, tenant, `/records/${order._id}/payments/manual-confirmation`, 'POST', payment);
  const facts = context => scoped(context, async () => ({
    stock: await Stock.find().select('stock reservedStock availableStock lastMovement').sort({ _id: 1 }).lean(),
    products: await Product.find().select('stock').sort({ _id: 1 }).lean(),
    customers: await Customer.find().select('stats').sort({ _id: 1 }).lean(),
    evidence: await Evidence.countDocuments(), sales: await Movement.countDocuments({ type: 'sale_out' }),
    events: await Event.countDocuments({ type: 'manual_payment_confirmed' }), invoices: await Invoice.countDocuments(),
    tasks: process.env.SAAS_AUTOMATION_ENABLED === 'true' ? await require('../models/TenantAutomationTask').countDocuments() : 0,
  }));
  await t.test('prepara dos negocios y concede el permiso solo al propietario o administrador del negocio', async () => {
    const context = expectStatus(await request(actorA, tenantA, '/context'), 200);
    assert.equal(context.capabilities.manualPayments, true); assert.equal(context.capabilities.postPaymentAutomation, false);
    assert(context.profile.permissions.includes('orders:confirm_manual_payment'));
    mainA = expectStatus(await request(actorA, tenantA, '/initialize', 'POST', {}), 201).mainBranch;
    mainB = expectStatus(await request(actorB, tenantB, '/initialize', 'POST', {}), 201).mainBranch;
    const input = { title: 'Producto de pago manual', price: 25000, cost: 10000, stock: 200, sku: 'SKU-MANUAL', category: 'General',
      description: 'Prueba', productType: 'physical', trackInventory: true, variantPreset: 'none', variantAxes: [], variants: [], active: true };
    expectStatus(await catalog(actorA, tenantA, '/products', 'POST', input), 201);
    expectStatus(await catalog(actorB, tenantB, '/products', 'POST', { ...input, price: 35000 }), 201);
    productA = await scoped(contextA, () => Product.findOne().lean()); productB = await scoped(contextB, () => Product.findOne().lean());
    orderA = await newOrder(actorA, tenantA, mainA, productA, 2); orderB = await newOrder(actorB, tenantB, mainB, productB, 2);
    expectStatus(await confirm(member, tenantA, orderA, paymentFor(orderA)), 403);
    expectStatus(await confirm(actorA, tenantB, orderB, paymentFor(orderB)), 403);
    expectStatus(await confirm(actorA, tenantA, orderB, paymentFor(orderB)), 404);
    await registryModels.Membership.create({ tenantId: tenantB.id, userId: actorA.id, role: 'admin' });
  });
  await t.test('monto, moneda y campos del navegador no pueden alterar los hechos del pedido', async () => {
    const before = await facts(contextA), payment = paymentFor(orderA);
    for (const extra of [{ amount: payment.amount + 1 }, { currency: 'USD' }, { method: 'gateway' }, { reference: 'x' }, { reason: 'x' }]) expectStatus(await confirm(actorA, tenantA, orderA, { ...payment, ...extra }), 422);
    for (const extra of [{ actor: { id: actorB.id } }, { status: 'paid' }, { branchId: mainB }, { invoice: true }]) expectStatus(await confirm(actorA, tenantA, orderA, { ...payment, ...extra }), 400);
    expectStatus(await confirm(actorA, tenantA, orderA, { ...payment, tenantId: tenantB.id }), 403);
    assert.deepEqual(await facts(contextA), before);
  });
  const sharedReference = 'MISMA-REFERENCIA-EN-DOS-NEGOCIOS';
  await t.test('confirma pedido, inventario, cliente y evidencia dentro de la misma transacción', async () => {
    const beforeA = await facts(contextA), beforeB = await facts(contextB), payment = paymentFor(orderA, sharedReference);
    const data = expectStatus(await confirm(actorA, tenantA, orderA, payment), 201);
    assert.equal(data.confirmed, true); assert.equal(data.order.status, 'paid'); assert.equal(data.evidence.actor.id, actorA.id); assert.equal(data.evidence.actor.role, 'owner');
    assert.deepEqual(data.postCommit, { status: 'deferred', scheduled: false, code: 'TENANT_POST_PAYMENT_NOT_READY', ...(process.env.SAAS_FACTUS_ENABLED === 'true' ? { fiscalTasks: 'tenant_pending' } : {}) });
    const after = await facts(contextA);
    assert.equal(after.evidence, beforeA.evidence + 1); assert.equal(after.sales, beforeA.sales + 1); assert.equal(after.events, beforeA.events + 1);
    assert.equal(after.stock[0].stock, beforeA.stock[0].stock - 2); assert.equal(after.stock[0].reservedStock, beforeA.stock[0].reservedStock - 2);
    assert.equal(after.products[0].stock, after.stock[0].stock); assert.equal(after.customers[0].stats.ordersCount, 1); assert.equal(after.customers[0].stats.totalSpent, orderA.total);
    assert.deepEqual(await facts(contextB), beforeB);
    const detail = expectStatus(await request(actorA, tenantA, `/records/${orderA._id}`), 200);
    assert.equal(detail.payment.manualConfirmation.reference, sharedReference); assert.equal(detail.invoiceAutomation.status, 'deferred');
    assert.equal((await scoped(contextA, () => Reservation.findOne({ order: orderA._id }).lean())).status, 'confirmed');
    assert.equal(after.invoices, 0);
  });
  await t.test('el replay idéntico devuelve la evidencia original sin duplicar inventario, cliente o eventos', async () => {
    const before = await facts(contextA);
    for (let i = 0; i < 2; i++) {
      const data = expectStatus(await confirm(actorA, tenantA, orderA, paymentFor(orderA, sharedReference)), 200);
      assert.equal(data.duplicate, true); assert.equal(data.postCommit.scheduled, false);
    }
    expectStatus(await confirm(actorA, tenantA, orderA, paymentFor(orderA, 'OTRA-REFERENCIA')), 409);
    assert.deepEqual(await facts(contextA), before);
  });
  await t.test('un mismo operador puede repetir la referencia en otro negocio sin mezclar su rol ni sus registros', async () => {
    const before = await facts(contextA);
    const data = expectStatus(await confirm(actorA, tenantB, orderB, paymentFor(orderB, sharedReference)), 201);
    assert.equal(data.evidence.actor.role, 'admin'); assert.equal(data.evidence.amount, orderB.payment.amount);
    assert.deepEqual(await facts(contextA), before);
    assert.equal((await facts(contextB)).customers[0].stats.ordersCount, 1);
  });
  await t.test('confirmaciones simultáneas idénticas producen un único hecho financiero', async () => {
    const order = await newOrder(), before = await facts(contextA), payment = paymentFor(order);
    const responses = await Promise.all(Array.from({ length: 4 }, () => confirm(actorA, tenantA, order, payment)));
    assert(responses.every(r => [200, 201].includes(r.status)), JSON.stringify(responses));
    assert.equal(responses.filter(r => r.status === 201).length, 1);
    const after = await facts(contextA);
    assert.equal(after.evidence, before.evidence + 1); assert.equal(after.sales, before.sales + 1); assert.equal(after.events, before.events + 1);
    assert.equal(after.stock[0].stock, before.stock[0].stock - 1); assert.equal(after.customers[0].stats.ordersCount, before.customers[0].stats.ordersCount + 1);
  });
  await t.test('dos evidencias distintas para un mismo pedido compiten sin duplicar el pago', async () => {
    const order = await newOrder(), before = await facts(contextA);
    const responses = await Promise.all([confirm(actorA, tenantA, order, paymentFor(order)), confirm(actorA, tenantA, order, paymentFor(order))]);
    assert.deepEqual(responses.map(r => r.status).sort(), [201, 409]);
    assert.equal((await facts(contextA)).sales, before.sales + 1);
  });
  await t.test('una referencia usada en otro pedido del mismo negocio produce conflicto', async () => {
    const order = await newOrder(), before = await facts(contextA);
    expectStatus(await confirm(actorA, tenantA, order, paymentFor(order, sharedReference.toLowerCase())), 409);
    assert.deepEqual(await facts(contextA), before);
  });
  await t.test('un fallo después de registrar la venta revierte evidencia, inventario, pedido y estadísticas', async () => {
    const order = await newOrder(), before = await facts(contextA), original = Event.create;
    Event.create = async () => { throw new Error('FORCED_PRIVATE_TRANSACTION_FAILURE'); };
    try { const response = await confirm(actorA, tenantA, order, paymentFor(order)); expectStatus(response, 500); assert(!JSON.stringify(response.data).includes('FORCED_PRIVATE')); }
    finally { Event.create = original; }
    assert.deepEqual(await facts(contextA), before);
    const stored = await scoped(contextA, () => Order.findById(order._id).lean()); assert.equal(stored.payment.status, 'pending_manual');
    assert.equal((await scoped(contextA, () => Reservation.findById(stored.inventoryControl.reservationId).lean())).status, 'pending');
  });
  await t.test('un fallo en la segunda línea revierte también la salida de inventario de la primera', async () => {
    expectStatus(await catalog(actorA, tenantA, '/products', 'POST', { title: 'Segunda línea', price: 20000, cost: 5000, stock: 10, sku: 'SKU-SECOND', category: 'General', description: 'Prueba', productType: 'physical', trackInventory: true, variantPreset: 'none', variantAxes: [], variants: [], active: true }), 201);
    const secondProduct = await scoped(contextA, () => Product.findOne({ sku: 'SKU-SECOND' }).lean());
    const input = payload(mainA, productA, randomUUID(), 1); input.items.push({ productId: String(secondProduct._id), quantity: 1 });
    const created = expectStatus(await request(actorA, tenantA, '/records/admin/manual', 'POST', input), 201).order;
    const order = expectStatus(await request(actorA, tenantA, `/records/${created._id}`), 200);
    const secondStock = await scoped(contextA, () => Stock.findOne({ product: secondProduct._id }).lean());
    await scoped(contextA, () => Stock.updateOne({ _id: secondStock._id }, { $set: { reservedStock: 0 } }));
    const before = await facts(contextA);
    expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 409);
    assert.deepEqual(await facts(contextA), before);
    await scoped(contextA, () => Stock.updateOne({ _id: secondStock._id }, { $set: { reservedStock: secondStock.reservedStock } }));
    expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 201);
    const after = await facts(contextA); assert.equal(after.sales, before.sales + 2); assert.equal(after.evidence, before.evidence + 1);
  });
  await t.test('referencias a cliente, sede, producto o reserva ajenos se rechazan antes de cobrar', async () => {
    const order = await newOrder(), stored = await scoped(contextA, () => Order.findById(order._id).lean());
    const foreignCustomer = await scoped(contextB, () => Customer.findOne().lean());
    const sibling = await newOrder();
    const reservationB = await scoped(contextB, () => Reservation.findOne({ order: orderB._id }).lean());
    const siblingReservation = await scoped(contextA, () => Reservation.findOne({ order: sibling._id }).lean());
    const mutations = [
      ['customer.customerId', String(foreignCustomer._id), stored.customer.customerId],
      ['branch', new mongoose.Types.ObjectId(mainB), stored.branch],
      ['inventoryControl.reservationId', reservationB._id, stored.inventoryControl.reservationId],
      ['inventoryControl.reservationId', siblingReservation._id, stored.inventoryControl.reservationId],
      ['items.0.productId', String(productB._id), stored.items[0].productId],
      ['inventoryAllocations.0.quantity', 999, stored.inventoryAllocations[0].quantity],
      ['coupon.code', 'NO-ADAPTADO', stored.coupon?.code || ''],
      ['storeCredit.applied', true, false],
      ['source', 'online', stored.source],
    ];
    for (const [path, injected, original] of mutations) {
      await scoped(contextA, () => Order.updateOne({ _id: order._id }, { $set: { [path]: injected } }));
      const beforeA = await facts(contextA), beforeB = await facts(contextB);
      expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 409);
      assert.deepEqual(await facts(contextA), beforeA); assert.deepEqual(await facts(contextB), beforeB);
      await scoped(contextA, () => Order.updateOne({ _id: order._id }, { $set: { [path]: original } }));
    }
  });
  await t.test('una reserva y asignación alteradas no pueden utilizar stock o productos de otro negocio', async () => {
    const order = await newOrder(), storedOrder = await scoped(contextA, () => Order.findById(order._id).lean());
    const reservation = await scoped(contextA, () => Reservation.findOne({ order: order._id }).lean());
    const foreignStock = await scoped(contextB, () => Stock.findOne().lean());
    for (const [field, value] of [['inventoryStock', foreignStock._id], ['product', productB._id]]) {
      await scoped(contextA, () => Reservation.updateOne({ _id: reservation._id }, { $set: { ['items.0.' + field]: value } }));
      await scoped(contextA, () => Order.updateOne({ _id: order._id }, { $set: { ['inventoryAllocations.0.' + field]: value } }));
      const beforeA = await facts(contextA), beforeB = await facts(contextB);
      expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 409);
      assert.deepEqual(await facts(contextA), beforeA); assert.deepEqual(await facts(contextB), beforeB);
      await scoped(contextA, () => Reservation.updateOne({ _id: reservation._id }, { $set: { ['items.0.' + field]: reservation.items[0][field] } }));
      await scoped(contextA, () => Order.updateOne({ _id: order._id }, { $set: { ['inventoryAllocations.0.' + field]: storedOrder.inventoryAllocations[0][field] } }));
    }
    await scoped(contextA, () => Order.updateOne({ _id: order._id }, { $set: { inventoryAllocations: [], 'inventoryControl.reservationRequired': false, 'inventoryControl.reservationId': null } }));
    expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 409);
  });
  await t.test('la reserva vencida o la sede deshabilitada impiden confirmar el pago', async () => {
    const order = await newOrder(), reservation = (await scoped(contextA, () => Reservation.findOne({ order: order._id }).lean()))._id;
    await scoped(contextA, () => Reservation.updateOne({ _id: reservation }, { $set: { expiresAt: new Date(Date.now() - 10000) } }));
    const before = await facts(contextA);
    expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 409); assert.deepEqual(await facts(contextA), before);
    const another = await newOrder();
    await scoped(contextA, () => Branch.updateOne({ _id: mainA }, { $set: { 'settings.allowManualOrders': false } }));
    try { expectStatus(await confirm(actorA, tenantA, another, paymentFor(another)), 409); }
    finally { await scoped(contextA, () => Branch.updateOne({ _id: mainA }, { $set: { 'settings.allowManualOrders': true } })); }
  });
  await t.test('un producto sin control de existencias confirma la venta sin inventar movimientos', async () => {
    expectStatus(await catalog(actorA, tenantA, '/products', 'POST', { title: 'Sin control de stock', price: 10000, cost: 0, stock: 0, sku: 'SKU-NONTRACKED', category: 'General', description: 'Prueba', productType: 'physical', trackInventory: false, variantPreset: 'none', variantAxes: [], variants: [], active: true }), 201);
    const product = await scoped(contextA, () => Product.findOne({ sku: 'SKU-NONTRACKED' }).lean());
    const order = await newOrder(actorA, tenantA, mainA, product), before = await facts(contextA);
    assert.equal(order.inventoryControl.reservationRequired, false);
    expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 201);
    const after = await facts(contextA); assert.equal(after.sales, before.sales); assert.equal(after.evidence, before.evidence + 1);
  });
  await t.test('no se consulta ningún proveedor ni se emiten documentos después del pago', async () => {
    assert(calls.every(url => url.startsWith('http://127.0.0.1:')));
    assert.equal((await facts(contextA)).invoices, 0); assert.equal((await facts(contextB)).invoices, 0);
    for (const route of [`/records/${orderA._id}/pdf`, `/records/${orderA._id}/invoice-xml`, `/records/${orderA._id}/refund`]) expectStatus(await request(actorA, tenantA, route, route.endsWith('/refund') ? 'POST' : 'GET', route.endsWith('/refund') ? {} : undefined), 503);
    expectStatus(await request(actorA, tenantA, `/records/${orderA._id}/status`, 'PATCH', { status: 'paid' }), 409);
  });
  await t.test('el ledger exige contexto válido, actor propio e índices físicos por negocio', async () => {
    await assert.rejects(Evidence.findOne().exec());
    await assert.rejects(scoped(contextA, () => Confirmation.confirmManualPayment({ orderId: orderA._id, payment: paymentFor(orderA), actor: { id: actorB.id, label: 'Ajeno', role: 'owner' } })), { code: 'TENANT_MANUAL_PAYMENT_FORBIDDEN' });
    const indexes = await Evidence.collection.listIndexes().toArray();
    assert(indexes.some(index => index.unique && index.key.tenantId === 1 && index.key.referenceKey === 1));
    assert(indexes.some(index => index.unique && index.key.tenantId === 1 && index.key.order === 1));
    const old = await Evidence.collection.insertOne({ provider: 'manual', order: new mongoose.Types.ObjectId(), referenceKey: 'unscoped' });
    try { assert((await catalogIndexPlan()).unscoped.some(row => row.collection === 'manual_payment_confirmations')); await assert.rejects(applyCatalogIndexes(), /CATALOG_MIGRATION_REVIEW_REQUIRED/); }
    finally { await Evidence.collection.deleteOne({ _id: old.insertedId }); }
    assert.equal((await catalogIndexPlan()).ready, true);
  });
  if (process.env.SAAS_AUTOMATION_ENABLED === 'true') await require('./helpers/tenantAutomationScenarios')({ t, scoped, contextA, contextB, tenantA, tenantB, actorA, actorB, member, registryModels, secret, serviceServer, newOrder, confirm, paymentFor, expectStatus, request, facts, Order, Reservation, Stock, Evidence, Event, Audit });
  if (process.env.SAAS_FACTUS_ENABLED === 'true') await require('./helpers/tenantFactusScenarios')({ t, scoped, contextA, contextB, tenantA, tenantB, actorA, actorB, member, registryModels, secret, serviceServer, newOrder, confirm, paymentFor, expectStatus, request, facts, Order, Reservation, Stock, Evidence, Event, Audit });
  if (process.env.SAAS_FACTUS_ENABLED === 'true') await require('./helpers/tenantFactusProductionScenarios')({ t, scoped, contextA, contextB, tenantA, tenantB, actorA, actorB, member, registryModels, secret, serviceServer, newOrder, confirm, paymentFor, expectStatus, request, facts, Order, Reservation, Stock, Evidence, Event, Audit });
  await t.test('el backend real inicia los pagos manuales y bloquea las rutas globales y los demás módulos', async () => {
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
      assert((await response.json()).data.some(row => row._id === String(orderB._id)));
      for (const route of ['/api/admin/customers', '/api/admin/customer-follow-ups/queue', '/api/newsletter', '/api/orders', '/api/payments']) assert.equal((await fetch(`${root}${route}`)).status, 503, route);
      assert(!output.includes('Limpieza automática diaria iniciada'));
      assert.equal((await catalogIndexPlan()).ready, true);
    } finally {
      child.kill('SIGTERM'); const deadline = setTimeout(() => child.kill('SIGKILL'), 5000);
      try { assert.equal(await exited, 0, output); } finally { clearTimeout(deadline); }
    }
  });
  await t.test('la revocación de pertenencia impide una nueva confirmación y la auditoría queda en el negocio', async () => {
    const order = await newOrder(), before = await facts(contextA);
    await registryModels.Membership.updateOne({ tenantId: tenantA.id, userId: actorA.id }, { $set: { status: 'suspended' } });
    expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 403);
    assert.deepEqual(await facts(contextA), before);
    const gate = require('../middleware/adminAccessGate');
    for (let i = 0; gate.pendingAuditCount() && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
    const audits = await scoped(contextA, () => Audit.find({}).lean());
    assert(audits.length > 0); assert(audits.every(row => row.tenantId === tenantA.id));
  });
});
