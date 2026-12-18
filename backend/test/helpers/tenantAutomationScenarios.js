'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
module.exports = async function scenarios(f) {
  const { t, scoped, contextA, contextB, tenantA, tenantB, actorA, actorB, member, registryModels, secret, serviceServer,
    newOrder, confirm, paymentFor, expectStatus, request, facts, Order, Reservation, Evidence, Event } = f;
  const Task = require('../../models/TenantAutomationTask');
  const { createAutomationClient } = require('../../saas/automation/automationClient');
  const { createTaskRunner } = require('../../saas/automation/taskRunner');
  const { createAutomationWorker } = require('../../saas/automation/worker');
  const { runWithAutomation, currentTenant } = require('../../saas/catalog/tenantPersistence');
  const { reconcilePaymentTasks } = require('../../saas/automation/paymentOutbox');
  const { expireInventoryReservations } = require('../../services/inventoryReservation/expireReservations');
  const client = createAutomationClient({ serviceUrl: `http://127.0.0.1:${serviceServer.address().port}`, secret });
  const workerScope = async (tenant, work) => runWithAutomation(await client.permit(tenant.id), work);
  let clock = Date.now();
  const runner = () => createTaskRunner({ now: () => new Date(clock), jitter: () => 0 });
  const getTask = (ctx = contextA) => scoped(ctx, () => Task.findOne({ key: 'maintenance' }).lean());
  const due = (ctx = contextA) => scoped(ctx, () => Task.updateOne({ key: 'maintenance' }, { $set: { status: 'pending', attempts: 0, nextAttemptAt: new Date(0) } }));

  await t.test('la autorización del worker no sirve para actuar como administrador y no admite JSON reconstruido', async () => {
    const context = await client.permit(tenantA.id);
    await runWithAutomation(context, async () => { assert.throws(currentTenant, { code: 'TENANT_CONTEXT_REQUIRED' }); assert.equal(await Evidence.countDocuments(), (await facts(contextA)).evidence); });
    assert.throws(() => runWithAutomation({ ...context }, () => {}));
    await assert.rejects(Task.findOne().exec());
  });
  await t.test('cada pago registra dos tareas bloqueadas sin ejecutar proveedores ni volver a confirmar inventario', async () => {
    const before = await facts(contextA), order = await newOrder(), payment = paymentFor(order);
    expectStatus(await confirm(actorA, tenantA, order, payment), 201);
    expectStatus(await confirm(actorA, tenantA, order, payment), 200);
    const tasks = await scoped(contextA, () => Task.find({ order: order._id }).lean());
    assert.equal(tasks.length, 2); assert.deepEqual(tasks.map(task => task.kind).sort(), ['fulfillment', 'invoice']);
    assert(tasks.every(task => task.status === 'blocked' && task.attempts === 0));
    assert.equal((await facts(contextA)).tasks, before.tasks + 2);
    assert.equal((await facts(contextA)).evidence, before.evidence + 1);
  });
  let expiredOrder;
  await t.test('un fallo después de liberar stock revierte toda la tarea y programa espera sin tocar el otro negocio', async () => {
    expiredOrder = await newOrder();
    await scoped(contextA, () => Reservation.updateOne({ order: expiredOrder._id }, { $set: { expiresAt: new Date(0) } }));
    const beforeA = await facts(contextA), beforeB = await facts(contextB);
    const failing = createTaskRunner({ now: () => new Date(clock), jitter: () => 0, perform: async (task, session) => {
      await expireInventoryReservations({ limit: 25 }, { session }); throw new Error('private-password-mongodb://internal');
    } });
    assert.equal((await workerScope(tenantA, () => failing.runOne())).status, 'retry_wait');
    const task = await getTask(); assert.equal(task.attempts, 1); assert.equal(task.lastCode, 'AUTOMATION_TASK_FAILED');
    assert.equal(task.nextAttemptAt.getTime(), clock + 5000);
    const after = await facts(contextA); assert.deepEqual({ ...after, tasks: beforeA.tasks }, beforeA);
    assert.deepEqual(await facts(contextB), beforeB);
    assert.equal((await scoped(contextA, () => Reservation.findOne({ order: expiredOrder._id }).lean())).status, 'pending');
    assert.equal((await workerScope(tenantA, () => runner().runOne())).status, 'idle');
  });
  await t.test('un nuevo proceso retoma el trabajo al vencer la espera y libera cada reserva una sola vez', async () => {
    const beforeB = await facts(contextB); clock += 5001;
    assert.equal((await workerScope(tenantA, () => runner().runOne())).status, 'completed');
    assert.equal((await scoped(contextA, () => Reservation.findOne({ order: expiredOrder._id }).lean())).status, 'expired');
    assert.equal((await scoped(contextA, () => Order.findById(expiredOrder._id).lean())).status, 'failed');
    assert.equal(await scoped(contextA, () => Event.countDocuments({ orderId: expiredOrder._id, type: 'status_changed', 'meta.by': 'reservation_expiration' })), 1);
    const task = await getTask(); assert.equal(task.attempts, 0); assert(task.expiredCount >= 1); assert(task.lastSuccessAt);
    const before = await facts(contextA); await due();
    const results = await Promise.all([workerScope(tenantA, () => runner().runOne()), workerScope(tenantA, () => runner().runOne())]);
    assert.equal(results.filter(result => result.status === 'completed').length, 1);
    assert.deepEqual(await facts(contextA), before); assert.deepEqual(await facts(contextB), beforeB);
  });
  await t.test('una tarea abandonada se recupera y el dueño anterior de la ejecución pierde su permiso de escritura', async () => {
    await due();
    let resume, entered;
    const gate = new Promise(resolve => { resume = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    const old = createTaskRunner({ now: () => new Date(clock), perform: async (task, session) => {
      entered(); await gate;
      const expired = await expireInventoryReservations({ limit: 25 }, { session });
      const recovered = await reconcilePaymentTasks(task.evidenceCursor, session);
      return { expired: expired.count, ...recovered };
    } });
    const inFlight = workerScope(tenantA, () => old.runOne()); await started;
    const owned = await getTask();
    await scoped(contextA, () => Task.updateOne({ _id: owned._id }, { $set: { leaseUntil: new Date(0) } }));
    try { assert.equal((await workerScope(tenantA, () => runner().runOne())).status, 'completed'); }
    finally { resume(); }
    assert.equal((await inFlight).status, 'lease_lost');
    assert.equal((await scoped(contextA, () => Task.updateOne({ _id: owned._id, leaseToken: owned.leaseToken }, { $set: { status: 'dead' } }))).matchedCount, 0);
  });
  await t.test('la reconciliación recupera tareas históricas ausentes sin repetir el pago ni los movimientos', async () => {
    const evidence = await scoped(contextA, () => Evidence.findOne().lean());
    await scoped(contextA, () => Task.deleteMany({ evidence: evidence._id }));
    const before = await facts(contextA); await due();
    assert.equal((await workerScope(tenantA, () => runner().runOne())).status, 'completed');
    const after = await facts(contextA); assert.equal(after.tasks, before.tasks + 2);
    assert.deepEqual({ ...after, tasks: before.tasks }, before);
    assert.equal(await scoped(contextA, () => Task.countDocuments({ evidence: evidence._id, status: 'blocked' })), 2);
  });
  await t.test('la recuperación avanza por lotes de 50 y omite evidencias sin un pedido válido propio', async () => {
    const mongoose = require('mongoose');
    const source = await scoped(contextA, () => Evidence.findOne().lean());
    const rows = Array.from({ length: 51 }, (_, i) => ({ ...source, _id: new mongoose.Types.ObjectId(), order: new mongoose.Types.ObjectId(), referenceKey: `orphan-${i}-${randomUUID()}` }));
    await scoped(contextA, () => Evidence.insertMany(rows));
    const session = await mongoose.startSession();
    try {
      await scoped(contextA, () => session.withTransaction(async () => {
        const first = await reconcilePaymentTasks(source._id, session);
        assert(first.evidenceCursor); assert.equal(first.recovered, 0);
        const second = await reconcilePaymentTasks(first.evidenceCursor, session);
        assert.equal(second.evidenceCursor, null); assert.equal(second.recovered, 0);
      }));
      assert.equal(await scoped(contextA, () => Task.countDocuments({ evidence: { $in: rows.map(row => row._id) } })), 0);
    } finally { await session.endSession(); await scoped(contextA, () => Evidence.deleteMany({ _id: { $in: rows.map(row => row._id) } })); }
  });
  await t.test('los reintentos tienen límite y la consulta no muestra datos privados del error', async () => {
    await due();
    const failing = createTaskRunner({ now: () => new Date(clock), jitter: () => 0, perform: async () => { throw new Error('private-password'); } });
    for (let i = 1; i <= 5; i++) {
      const result = await workerScope(tenantA, () => failing.runOne());
      assert.equal(result.status, i === 5 ? 'dead' : 'retry_wait');
      const task = await getTask(); assert.equal(task.attempts, i);
      if (i < 5) { assert.equal(task.nextAttemptAt.getTime() - clock, 5000 * 2 ** (i - 1)); clock = task.nextAttemptAt.getTime() + 1; }
    }
    assert.equal((await workerScope(tenantA, () => runner().runOne())).status, 'idle');
    const data = expectStatus(await request(actorA, tenantA, '/automation'), 200).data;
    assert.equal(data.maintenance.status, 'dead'); assert(!JSON.stringify(data).includes('private-password'));
    assert(!JSON.stringify(data).includes('leaseToken'));
  });
  await t.test('solo el administrador del negocio puede reanudar la tarea detenida y queda auditado', async () => {
    const task = await getTask();
    expectStatus(await request(member, tenantA, '/automation'), 403);
    expectStatus(await request(actorB, tenantB, `/automation/${task._id}/retry`, 'POST', {}), 404);
    expectStatus(await request(member, tenantA, `/automation/${task._id}/retry`, 'POST', {}), 403);
    expectStatus(await request(actorA, tenantA, `/automation/${task._id}/retry`, 'POST', { kind: 'invoice' }), 400);
    expectStatus(await request(actorA, tenantA, `/automation/${task._id}/retry`, 'POST', {}), 200);
    expectStatus(await request(actorA, tenantA, `/automation/${task._id}/retry`, 'POST', {}), 409);
    const reset = await getTask(); assert.equal(reset.attempts, 0); assert.equal(reset.manualRetries, 1); assert.equal(String(reset.lastRetryBy), actorA.id);
    const blocked = await scoped(contextA, () => Task.findOne({ kind: 'invoice' }).lean());
    expectStatus(await request(actorA, tenantA, `/automation/${blocked._id}/retry`, 'POST', {}), 409);
    assert.equal((await workerScope(tenantA, () => runner().runOne())).status, 'completed');
    const gate = require('../../middleware/adminAccessGate');
    for (let i = 0; gate.pendingAuditCount() && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert(await scoped(contextA, () => f.Audit.exists({ path: { $regex: '/automation/' }, success: true })));
  });
  await t.test('el registro pagina negocios y suspender uno impide nuevas ejecuciones y consultas', async () => {
    const added = Array.from({ length: 51 }, (_, i) => ({ _id: randomUUID(), name: `Página ${i}`, slug: `pagination-${i}`, ownerUserId: actorA.id, status: 'preparing' }));
    await registryModels.Tenant.insertMany(added);
    try {
      const first = await client.listTenants(); assert.equal(first.tenantIds.length, 50); assert(first.nextCursor);
      const second = await client.listTenants(first.nextCursor); assert.equal(second.tenantIds.length, 3); assert.equal(second.nextCursor, null);
      assert.equal(new Set([...first.tenantIds, ...second.tenantIds]).size, 53);
    } finally { await registryModels.Tenant.deleteMany({ _id: { $in: added.map(row => row._id) } }); }
    await due(); const before = await getTask();
    await registryModels.Tenant.updateOne({ _id: tenantA.id }, { $set: { status: 'suspended' } });
    try {
      await assert.rejects(client.permit(tenantA.id));
      assert(!(await client.listTenants()).tenantIds.includes(tenantA.id));
      expectStatus(await request(actorA, tenantA, '/automation'), 403);
      assert.deepEqual(await getTask(), before);
    } finally { await registryModels.Tenant.updateOne({ _id: tenantA.id }, { $set: { status: 'preparing' } }); }
  });
  await t.test('el worker evita superposición, respeta mantenimiento y detiene nuevas tareas al apagarse', async () => {
    let resolve, entered, calls = 0;
    const gate = new Promise(done => { resolve = done; }), started = new Promise(done => { entered = done; });
    const worker = createAutomationWorker({ client, runner: { runOne: async () => { calls += 1; entered(); await gate; return { status: 'completed' }; } } });
    const running = worker.tick(); await started;
    await worker.tick(); assert.equal(calls, 1); assert.equal(worker.metrics().running, true);
    worker.stop(); resolve(); await running; assert.equal(worker.metrics().running, false); assert.equal(calls, 1);
    const paused = createAutomationWorker({ client, isReady: () => false, runner: { runOne: () => assert.fail('MUST_NOT_RUN') } });
    await paused.tick(); assert.equal(paused.metrics().cycles, 0);
    const offline = createAutomationWorker({ client: { listTenants: async () => { throw new Error('offline'); } }, logger: { warn() {} } });
    await offline.tick(); assert.equal(offline.metrics().failures, 1);
  });
};
