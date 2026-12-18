'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
module.exports = async function productionScenarios(f) {
  const { t, scoped, contextA, contextB, actorA, actorB, tenantA, tenantB, request, expectStatus, newOrder, confirm, paymentFor, facts } = f;
  const Profile = require('../../models/TenantFactusProfile'), Operation = require('../../models/TenantFactusOperation');
  const Task = require('../../models/TenantAutomationTask'), Invoice = require('../../models/ElectronicInvoice');
  const { createFactusJobRunner } = require('../../saas/factus/jobRunner');
  const { runWithAutomation } = require('../../saas/catalog/tenantPersistence');
  const { createAutomationClient } = require('../../saas/automation/automationClient');
  const client = createAutomationClient({ serviceUrl: `http://127.0.0.1:${f.serviceServer.address().port}`, secret: f.secret });
  const api = (actor, tenant, path, method = 'GET', body) => request(actor, tenant, '/factus' + path, method, body, {}, 'finance');
  const originalFetch = global.fetch, calls = [], documents = new Map();
  let pauseBeforePost = false;
  const bucket = (env, code) => { const key = env + ':' + code; if (!documents.has(key)) documents.set(key, new Map()); return documents.get(key); };
  const nit = code => code === 'A' ? '900000001' : '900000002';
  const ranges = code => [{ id: code === 'A' ? 101 : 201, document: '21', prefix: 'P' + code, from: 1, to: 99999, current: 1, is_active: true, start_date: '2000-01-01', end_date: '2099-12-31' },
    { id: code === 'A' ? 102 : 202, document: '22', prefix: 'PC' + code, current: 1, is_active: true }];
  for (const [ctx, code] of [[contextA, 'A'], [contextB, 'B']]) {
    const rows = await scoped(ctx, () => Operation.find({ status: 'accepted' }).select('+payload').lean());
    for (const op of rows) bucket('sandbox', code).set(op.reference, { reference_code: op.reference, number: op.number, total: op.totals.total,
      company: { nit: op.issuerNit }, customer: op.payload.customer, numbering_range: { id: op.rangeId }, is_validated: true,
      cufe: op.fiscalHash, bill_number: op.payload.bill_number, resource: op.kind === 'invoice' ? 'bills' : 'credit-notes' });
  }
  global.fetch = async (url, options = {}) => {
    const u = new URL(String(url));
    if (!['api.factus.com.co', 'api-sandbox.factus.com.co'].includes(u.hostname)) return originalFetch(url, options);
    const environment = u.hostname === 'api.factus.com.co' ? 'production' : 'sandbox';
    const body = options.body instanceof URLSearchParams ? Object.fromEntries(options.body) : options.body ? JSON.parse(options.body) : null;
    const code = u.pathname === '/oauth/token' ? body.client_id.endsWith('_A') ? 'A' : 'B' : options.headers.authorization.endsWith(':A') ? 'A' : 'B';
    calls.push({ environment, path: u.pathname, method: options.method, body, code });
    if (u.pathname === '/oauth/token') {
      assert.equal(body.client_id, (environment === 'production' ? 'PROD_' : 'CLIENT_') + code);
      assert.equal(body.client_secret, environment === 'production' ? 'prod-secret-' + code : 'secret-' + code + '-version');
      return Response.json({ access_token: environment + ':' + code });
    }
    assert.equal(options.headers.authorization, 'Bearer ' + environment + ':' + code);
    if (u.pathname === '/v2/companies') return Response.json({ data: { id: code, nit: nit(code) } });
    if (u.pathname === '/v2/numbering-ranges') return Response.json({ data: ranges(code).filter(r => r.document === u.searchParams.get('filter[document]')), pagination: { last_page: 1 } });
    if (/^\/v2\/numbering-ranges\/\d+$/.test(u.pathname)) {
      if (pauseBeforePost) { pauseBeforePost = false; await Profile.updateOne({ active: true }, { $set: { enabled: false } }); }
      return Response.json({ data: ranges(code).find(r => r.id === Number(u.pathname.split('/').at(-1))) });
    }
    const resource = u.pathname.includes('credit-notes') ? 'credit-notes' : 'bills', docs = bucket(environment, code);
    if (u.pathname === '/v2/' + resource) return Response.json({ data: [...docs.values()].filter(d => d.resource === resource && d.reference_code === u.searchParams.get('filter[reference_code]')), pagination: { last_page: 1 } });
    if (u.pathname === '/v2/' + resource + '/validate') {
      assert.equal(environment, 'production'); assert.equal(body.send_email, false); assert(body.reference_code.includes(':production:'));
      const range = ranges(code).find(r => r.id === body.numbering_range_id); assert(range);
      const hash = createHash('sha384').update(body.reference_code).digest('hex');
      const doc = { resource, reference_code: body.reference_code, number: range.prefix + (docs.size + 1), total: body.payment_details[0].amount,
        company: { nit: nit(code) }, customer: body.customer, numbering_range: { id: range.id }, is_validated: true,
        cufe: resource === 'bills' ? hash : '', cude: resource === 'credit-notes' ? hash : '', bill_number: body.bill_number };
      docs.set(body.reference_code, doc); return Response.json({ data: doc });
    }
    const doc = [...docs.values()].find(d => d.resource === resource && d.number === u.pathname.split('/')[3]);
    if (!doc) return Response.json({}, { status: 404 });
    if (u.pathname.endsWith('/download-pdf')) return Response.json({ data: { pdf_base_64_encoded: Buffer.from('%PDF-1.7\n' + environment).toString('base64') } });
    if (u.pathname.endsWith('/download-xml')) return Response.json({ data: { xml_base_64_encoded: Buffer.from('<Invoice>' + environment + '</Invoice>').toString('base64') } });
    return Response.json({ data: doc });
  };
  const config = (code, revision, environment = 'production') => ({ revision, environment, issuerNit: nit(code), clientId: (environment === 'production' ? 'PROD_' : 'CLIENT_') + code,
    clientSecret: environment === 'production' ? 'prod-secret-' + code : 'secret-' + code + '-version', username: 'owner-' + code, password: 'private-' + environment + '-' + code });
  const run = async (tenant = tenantA) => runWithAutomation(await client.permit(tenant.id), () => createFactusJobRunner().runOne());
  const ownBranch = ctx => scoped(ctx, () => require('../../models/Branch').findOne({ isMain: true }).lean());
  const activation = async (ctx, revision, code) => ({ revision, enabled: true, productionConfirmed: true, invoiceRangeId: code === 'A' ? 101 : 201,
    creditNoteRangeId: code === 'A' ? 102 : 202, branchIds: [String((await ownBranch(ctx))._id)] });
  const paid = async () => { const order = await newOrder(); expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 201); return order; };
  let oldOrder, opA, opB, note, revisionA;
  try {
    await t.test('cambiar a Producción exige las cuatro credenciales y deja el perfil desactivado', async () => {
      oldOrder = await paid();
      const previous = expectStatus(await api(actorA, tenantA, '/profile'), 200).data;
      expectStatus(await api(actorA, tenantA, '/profile', 'PUT', { revision: previous.revision, environment: 'production', issuerNit: nit('A') }), 400);
      const p = expectStatus(await api(actorA, tenantA, '/profile', 'PUT', config('A', previous.revision)), 200).data;
      revisionA = p.revision; assert.equal(p.environment, 'production'); assert.equal(p.enabled, false); assert.equal(p.verifiedAt, null);
      assert.equal((await run()).status, 'not_configured'); assert.equal(calls.length, 0);
    });
    await t.test('verificar no emite y activar Producción exige confirmación explícita del propietario', async () => {
      expectStatus(await api(actorA, tenantA, '/verify', 'POST', { revision: revisionA }), 200);
      assert(calls.every(c => c.environment === 'production')); assert(!calls.some(c => c.path.endsWith('/validate')));
      const body = await activation(contextA, revisionA, 'A');
      expectStatus(await api(actorA, tenantA, '/activation', 'POST', { ...body, productionConfirmed: false }), 400);
      const p = expectStatus(await api(actorA, tenantA, '/activation', 'POST', body), 200).data;
      assert(p.productionActivatedAt); assert.equal(p.enabled, true);
      const stored = await scoped(contextA, () => Profile.findOne({ active: true }).lean()); assert.equal(String(stored.productionActivatedBy), actorA.id);
      const b = expectStatus(await api(actorB, tenantB, '/profile'), 200).data;
      const pB = expectStatus(await api(actorB, tenantB, '/profile', 'PUT', config('B', b.revision)), 200).data;
      expectStatus(await api(actorB, tenantB, '/verify', 'POST', { revision: pB.revision }), 200);
      expectStatus(await api(actorB, tenantB, '/activation', 'POST', await activation(contextB, pB.revision, 'B')), 200);
    });
    await t.test('activar Producción no adopta pagos, tareas ni documentos antiguos de Sandbox', async () => {
      const before = calls.length; assert.equal((await run()).status, 'idle'); assert.equal(calls.length, before);
      expectStatus(await api(actorA, tenantA, `/orders/${oldOrder._id}/invoice`, 'POST', {}), 409);
      const task = await scoped(contextA, () => Task.findOne({ order: oldOrder._id, kind: 'invoice' }).lean()); assert.equal(task.fiscalEnvironment, 'sandbox');
    });
    await t.test('un pago nuevo se vincula a Producción y dos trabajadores emiten solo una factura', async () => {
      const order = await paid(), before = await facts(contextA), other = await facts(contextB);
      const task = await scoped(contextA, () => Task.findOne({ order: order._id, kind: 'invoice' }).lean()); assert.equal(task.fiscalEnvironment, 'production');
      const rotated = expectStatus(await api(actorA, tenantA, '/profile', 'PUT', { ...config('A', revisionA), password: 'private-production-A-rotated' }), 200).data;
      revisionA = rotated.revision;
      expectStatus(await api(actorA, tenantA, '/verify', 'POST', { revision: revisionA }), 200);
      expectStatus(await api(actorA, tenantA, '/activation', 'POST', await activation(contextA, revisionA, 'A')), 200);
      const result = await Promise.all([run(), run()]); assert.equal(result.filter(r => r.status === 'completed').length, 1, JSON.stringify(result));
      opA = await scoped(contextA, () => Operation.findOne({ task: task._id }).lean()); assert.equal(opA.environment, 'production'); assert.equal(opA.status, 'accepted');
      assert.equal(String(opA.profile), String(task.fiscalProfile)); assert.notEqual(String(opA.profile), rotated.id);
      assert.equal((await scoped(contextA, () => Invoice.findById(opA.invoice).lean())).dianResponse.environment, '1');
      assert.deepEqual({ ...await facts(contextA), invoices: before.invoices }, before); assert.deepEqual(await facts(contextB), other);
      assert.equal(calls.filter(c => c.path === '/v2/bills/validate' && c.body.reference_code === opA.reference).length, 1);
    });
    await t.test('el segundo propietario conecta su cuenta real sin utilizar credenciales o documentos ajenos', async () => {
      const branch = await ownBranch(contextB), product = await scoped(contextB, () => require('../../models/Product').findOne({ sku: 'SKU-MANUAL' }).lean());
      const order = await newOrder(actorB, tenantB, branch._id, product); expectStatus(await confirm(actorB, tenantB, order, paymentFor(order)), 201);
      assert.equal((await run(tenantB)).status, 'completed'); opB = await scoped(contextB, () => Operation.findOne({ order: order._id }).lean());
      assert.equal(opB.environment, 'production'); assert(opB.number.startsWith('PB')); expectStatus(await api(actorA, tenantA, `/operations/${opB._id}/pdf`), 404);
    });
    await t.test('la nota real exige confirmar el entorno de su factura y no repite el cobro o inventario', async () => {
      const path = `/invoices/${opA.invoice}/credit-note`, body = { reason: 'Anulación total del documento', confirmed: true };
      expectStatus(await api(actorA, tenantA, path, 'POST', body), 400); expectStatus(await api(actorA, tenantA, path, 'POST', { ...body, environment: 'sandbox' }), 400);
      expectStatus(await api(actorA, tenantA, path, 'POST', { ...body, environment: 'production' }), 202);
      const before = await facts(contextA); assert.equal((await run()).status, 'completed'); assert.deepEqual(await facts(contextA), before);
      note = await scoped(contextA, () => Operation.findOne({ order: opA.order, kind: 'credit_note' }).lean()); assert.equal(note.environment, 'production');
      assert.equal((await scoped(contextA, () => Invoice.findById(opA.invoice).lean())).creditNotes.length, 1);
    });
    await t.test('documentos históricos y descargas mantienen su proveedor aunque cambie el entorno activo', async () => {
      const sandbox = await scoped(contextA, () => Operation.findOne({ environment: 'sandbox', status: 'accepted' }).lean());
      const before = calls.length; expectStatus(await api(actorA, tenantA, `/operations/${sandbox._id}/pdf`), 200);
      assert(calls.slice(before).every(c => c.environment === 'sandbox'));
      for (const op of [opA, note]) { const start = calls.length; expectStatus(await api(actorA, tenantA, `/operations/${op._id}/xml`), 200); assert(calls.slice(start).every(c => c.environment === 'production')); }
    });
    await t.test('resúmenes, consultas y agregaciones excluyen las facturas de prueba en Producción', async () => {
      const summary = expectStatus(await request(actorA, tenantA, '/billing/summary', 'GET', undefined, {}, 'finance'), 200).data;
      assert.equal(summary.mode, 'production'); assert.equal(summary.validated, 1); assert.equal(summary.creditNotes, 1);
      const result = expectStatus(await request(actorA, tenantA, '/billing/documents', 'GET', undefined, {}, 'finance'), 200).data;
      assert.equal(result.rows.length, 1); assert.equal(result.rows[0].environment, 'production');
      const credits = expectStatus(await request(actorA, tenantA, '/billing/credit-notes', 'GET', undefined, {}, 'finance'), 200).data;
      assert.equal(credits.rows.length, 1); assert.equal(credits.rows[0].environment, 'production'); assert.equal(credits.rows[0].invoice.environment, 'production');
      const { withInvoiceEnvironment } = require('../../saas/factus/readScope');
      const counts = await scoped(contextA, () => Promise.all([withInvoiceEnvironment('production', () => Invoice.countDocuments()), withInvoiceEnvironment('sandbox', () => Invoice.countDocuments())]));
      assert.equal(counts[0], 1); assert(counts[1] > 1);
      const aggregate = await scoped(contextA, () => withInvoiceEnvironment('production', () => Invoice.aggregate([{ $count: 'n' }]))); assert.equal(aggregate[0].n, 1);
    });
    await t.test('pausar el perfil antes de emitir detiene el POST y permite retomarlo una sola vez', async () => {
      const order = await paid(); pauseBeforePost = true;
      const result = await run(); assert.equal(result.code, 'FACTUS_PROFILE_CONFLICT');
      const op = await scoped(contextA, () => Operation.findOne({ order: order._id }).lean()); assert.equal(op.dispatchedAt, null);
      const posts = () => calls.filter(c => c.path === '/v2/bills/validate' && c.body.reference_code === op.reference).length;
      assert.equal(posts(), 0);
      expectStatus(await api(actorA, tenantA, '/activation', 'POST', await activation(contextA, revisionA, 'A')), 200);
      await scoped(contextA, () => Task.updateOne({ _id: op.task }, { $set: { nextAttemptAt: new Date(0) } }));
      assert.equal((await run()).status, 'completed'); assert.equal(posts(), 1);
    });
    await t.test('recuperar tareas sin evidencia de su entorno no las envía automáticamente a Producción o Sandbox', async () => {
      const order = await paid(); await scoped(contextA, () => Task.deleteMany({ order: order._id }));
      const session = await require('mongoose').startSession();
      try { await scoped(contextA, () => session.withTransaction(() => require('../../saas/automation/paymentOutbox').reconcilePaymentTasks(null, session))); }
      finally { await session.endSession(); }
      const task = await scoped(contextA, () => Task.findOne({ order: order._id, kind: 'invoice' }).lean()); assert.equal(task.fiscalEnvironment, 'unassigned');
      const start = calls.length; assert.equal((await run()).status, 'idle'); assert.equal(calls.length, start);
      expectStatus(await api(actorA, tenantA, `/orders/${order._id}/invoice`, 'POST', {}), 409);
    });
    await t.test('volver a Sandbox no reutiliza claves reales y permite consultar la factura de Producción original', async () => {
      expectStatus(await api(actorA, tenantA, '/profile', 'PUT', { revision: revisionA, issuerNit: nit('A'), environment: 'sandbox' }), 400);
      const p = expectStatus(await api(actorA, tenantA, '/profile', 'PUT', config('A', revisionA, 'sandbox')), 200).data; assert.equal(p.environment, 'sandbox'); assert.equal(p.enabled, false);
      const start = calls.length; expectStatus(await api(actorA, tenantA, `/operations/${opA._id}/pdf`), 200); assert(calls.slice(start).every(c => c.environment === 'production'));
      const production = await scoped(contextA, () => Profile.findById(opA.profile).select('+credentials').lean()); assert.equal(production.environment, 'production'); assert(production.credentials.password.startsWith('tenant-factus:v1:'));
    });
  } finally {
    for (const ctx of [contextA, contextB]) await scoped(ctx, () => Profile.updateMany({ active: true }, { $set: { enabled: false } }));
    global.fetch = originalFetch;
  }
};
