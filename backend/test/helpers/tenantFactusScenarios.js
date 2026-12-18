'use strict';
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
module.exports = async function scenarios(f) {
  const { t, scoped, contextA, contextB, tenantA, tenantB, actorA, actorB, member, newOrder, confirm, paymentFor, expectStatus, request, facts } = f;
  const Profile = require('../../models/TenantFactusProfile'), Operation = require('../../models/TenantFactusOperation');
  const Task = require('../../models/TenantAutomationTask'), Invoice = require('../../models/ElectronicInvoice');
  const { createFactusJobRunner } = require('../../saas/factus/jobRunner');
  const { createAutomationClient } = require('../../saas/automation/automationClient');
  const { runWithAutomation } = require('../../saas/catalog/tenantPersistence');
  const credentials = require('../../saas/factus/credentials');
  const client = createAutomationClient({ serviceUrl: `http://127.0.0.1:${f.serviceServer.address().port}`, secret: f.secret });
  const api = (actor, tenant, path, method = 'GET', body) => request(actor, tenant, '/factus' + path, method, body, {}, 'finance');
  const originalFetch = global.fetch, calls = [], documents = { A: new Map(), B: new Map() };
  let drop = false, dropBeforePersist = false, corrupt = false, rejectAuth = false, mismatchCompany = false;
  const ranges = code => [{ id: code === 'A' ? 101 : 201, document: '21', prefix: code, from: 1, to: 999999, current: 1, start_date: '2000-01-01', end_date: '2099-12-31', is_active: true, is_external: false },
    { id: code === 'A' ? 102 : 202, document: '22', prefix: code + 'C', current: 1, is_active: true, is_external: false }];
  global.fetch = async (url, options = {}) => {
    if (!String(url).startsWith('https://api-sandbox.factus.com.co/')) return originalFetch(url, options);
    const u = new URL(url), path = u.pathname;
    const body = options.body instanceof URLSearchParams ? Object.fromEntries(options.body) : options.body ? JSON.parse(options.body) : null;
    const code = path === '/oauth/token' ? (body.client_id === 'CLIENT_A' ? 'A' : 'B') : String(options.headers.authorization || '').endsWith('token-A') ? 'A' : 'B';
    calls.push({ path, search: u.search, method: options.method, body, code, redirect: options.redirect });
    if (path === '/oauth/token') {
      if (rejectAuth) return Response.json({ password: 'SECRET_FROM_PROVIDER' }, { status: 401 });
      assert.equal(body.client_secret, `secret-${code}-version`); assert.match(body.password, new RegExp(`^password-${code}`));
      return Response.json({ access_token: `token-${code}`, token_type: 'Bearer' });
    }
    if (path === '/v2/companies') return Response.json({ data: { id: code, nit: mismatchCompany ? '12345' : code === 'A' ? '900000001' : '900000002' } });
    if (path === '/v2/numbering-ranges') return Response.json({ data: ranges(code).filter(r => r.document === u.searchParams.get('filter[document]')), pagination: { last_page: 1 } });
    if (/^\/v2\/numbering-ranges\/\d+$/.test(path)) return Response.json({ data: ranges(code).find(r => r.id === Number(path.split('/').at(-1))) });
    const resource = path.includes('credit-notes') ? 'credit-notes' : 'bills';
    if (path === `/v2/${resource}`) return Response.json({ data: [...documents[code].values()].filter(d => d.resource === resource && d.reference_code === u.searchParams.get('filter[reference_code]')), pagination: { last_page: 1 } });
    if (path === `/v2/${resource}/validate`) {
      assert.equal(body.send_email, false);
      if (dropBeforePersist) { dropBeforePersist = false; throw new Error('request lost before provider acceptance'); }
      const previous = documents[code].get(body.reference_code), range = ranges(code).find(r => r.id === body.numbering_range_id); assert(range);
      const doc = previous || { reference_code: body.reference_code, number: `${range.prefix}${documents[code].size + 1}`, total: body.payment_details[0].amount,
        customer: body.customer, company: { nit: code === 'A' ? '900000001' : '900000002' }, numbering_range: { id: range.id }, is_validated: true,
        cufe: createHash('sha384').update(body.reference_code).digest('hex'), bill_number: body.bill_number, resource };
      documents[code].set(body.reference_code, doc);
      if (drop) { drop = false; throw new Error('response lost SECRET_FROM_PROVIDER'); }
      return Response.json({ data: corrupt ? { ...doc, reference_code: 'foreign-reference' } : doc });
    }
    const number = path.split('/')[3], doc = [...documents[code].values()].find(d => d.number === number && d.resource === resource);
    if (!doc) return Response.json({}, { status: 404 });
    if (path.endsWith('/download-pdf')) return Response.json({ data: { pdf_base_64_encoded: Buffer.from('%PDF-1.7\nSandbox document').toString('base64') } });
    if (path.endsWith('/download-xml')) return Response.json({ data: { xml_base_64_encoded: Buffer.from('<Invoice>Sandbox</Invoice>').toString('base64') } });
    return Response.json({ data: corrupt ? { ...doc, total: '1.00' } : doc });
  };
  const config = code => ({ revision: 0, issuerNit: code === 'A' ? '900000001' : '900000002', clientId: `CLIENT_${code}`, clientSecret: `secret-${code}-version`, username: `user-${code}`, password: `password-${code}` });
  let profileA, operationA, noteOperation;
  const focus = async (ctx, id) => scoped(ctx, async () => {
    await Task.updateMany({ kind: { $in: ['invoice', 'credit_note'] }, _id: { $ne: id } }, { $set: { status: 'dead', attempts: 5, lastCode: 'FACTUS_TEST_HELD' } });
    await Task.updateOne({ _id: id }, { $set: { status: 'pending', nextAttemptAt: new Date(0), attempts: 0 } });
  });
  const run = async (tenant = tenantA) => runWithAutomation(await client.permit(tenant.id), () => createFactusJobRunner().runOne());
  const paid = async () => { const order = await newOrder(); expectStatus(await confirm(actorA, tenantA, order, paymentFor(order)), 201); const task = await scoped(contextA, () => Task.findOne({ order: order._id, kind: 'invoice' }).lean()); await focus(contextA, task._id); return { order, task }; };
  try {
    await t.test('Factus exige permisos propios y cifra las claves por negocio y versión', async () => {
      for (const [actor, tenant] of [[member, tenantA], [actorB, tenantA]]) assert([403, 409].includes((await api(actor, tenant, '/profile', 'PUT', config('A'))).status));
      profileA = expectStatus(await api(actorA, tenantA, '/profile', 'PUT', config('A')), 200).data;
      expectStatus(await api(actorB, tenantB, '/profile', 'PUT', config('B')), 200);
      assert.equal(profileA.revision, 1); assert.equal(profileA.enabled, false);
      const raw = await scoped(contextA, () => Profile.findOne({ active: true }).select('+credentials').lean());
      assert(Object.values(raw.credentials).every(v => v.startsWith('tenant-factus:v1:'))); assert(!JSON.stringify(profileA).includes('secret-A'));
      await assert.rejects(scoped(contextB, () => credentials.open(raw)), { code: 'FACTUS_CREDENTIAL_UNREADABLE' });
      expectStatus(await api(actorA, tenantA, '/profile', 'PUT', { ...config('A'), environment: 'production' }), 400);
      expectStatus(await api(actorA, tenantA, '/profile', 'PUT', config('A')), 409);
    });
    await t.test('comprueba el NIT y consulta solo los rangos de su cuenta', async () => {
      mismatchCompany = true; expectStatus(await api(actorA, tenantA, '/verify', 'POST', { revision: 1 }), 409); mismatchCompany = false;
      profileA = expectStatus(await api(actorA, tenantA, '/verify', 'POST', { revision: 1 }), 200).data;
      expectStatus(await api(actorB, tenantB, '/verify', 'POST', { revision: 1 }), 200);
      assert(profileA.verifiedAt); assert.deepEqual(profileA.ranges.map(r => r.id), [101, 102]); assert(profileA.ranges.every(r => !('technicalKey' in r)));
    });
    await t.test('activar exige rangos y sedes propios; un miembro no obtiene facultades fiscales', async () => {
      const a = expectStatus(await api(actorA, tenantA, '/branches'), 200).data, b = expectStatus(await api(actorB, tenantB, '/branches'), 200).data;
      const body = { revision: 1, enabled: true, invoiceRangeId: 101, creditNoteRangeId: 102, branchIds: [String(a[0]._id)] };
      expectStatus(await api(actorA, tenantA, '/activation', 'POST', { ...body, invoiceRangeId: 201 }), 409);
      expectStatus(await api(actorA, tenantA, '/activation', 'POST', { ...body, branchIds: [String(b[0]._id)] }), 409);
      expectStatus(await api(actorA, tenantA, '/activation', 'POST', body), 200);
      expectStatus(await api(actorB, tenantB, '/activation', 'POST', { ...body, invoiceRangeId: 201, creditNoteRangeId: 202, branchIds: [String(b[0]._id)] }), 200);
      expectStatus(await api(member, tenantA, '/jobs'), 403);
      for (const ctx of [contextA, contextB]) await scoped(ctx, () => Task.updateMany({ kind: 'invoice' }, { $set: { status: 'dead', attempts: 5 } }));
    });
    await t.test('una sede no seleccionada no emite aunque conserve el permiso general', async () => {
      const Branch = require('../../models/Branch'), main = await scoped(contextA, () => Branch.findOne({ isMain: true }).lean());
      const other = await scoped(contextA, () => Branch.create({ name: 'Sede fiscal alternativa', code: 'FACTUS-ALT', type: 'store' }));
      const body = { revision: 1, enabled: true, invoiceRangeId: 101, creditNoteRangeId: 102, branchIds: [String(other._id)] };
      assert.deepEqual(expectStatus(await api(actorA, tenantA, '/activation', 'POST', body), 200).data.branchIds, [String(other._id)]);
      assert.equal((await scoped(contextA, () => Branch.findById(main._id).lean())).settings.allowElectronicInvoice, true);
      const p = await paid(), before = calls.length; assert.equal((await run()).code, 'FACTUS_BRANCH_DISABLED'); assert.equal(calls.length, before);
      assert.equal(await scoped(contextA, () => Operation.countDocuments({ task: p.task._id })), 0);
      expectStatus(await api(actorA, tenantA, '/activation', 'POST', { ...body, branchIds: [String(main._id)] }), 200);
      assert.deepEqual(expectStatus(await api(actorA, tenantA, '/profile'), 200).data.branchIds, [String(main._id)]);
    });
    await t.test('dos trabajadores emiten una sola factura sin repetir cobro o existencias', async () => {
      const p = await paid(), beforeA = await facts(contextA), beforeB = await facts(contextB);
      const results = await Promise.all([run(), run()]); assert.equal(results.filter(r => r.status === 'completed').length, 1, JSON.stringify(results));
      operationA = await scoped(contextA, () => Operation.findOne({ task: p.task._id }).select('+payload').lean());
      assert.equal(operationA.status, 'accepted'); assert(operationA.reference.includes(tenantA.id));
      assert.equal(await scoped(contextA, () => Invoice.countDocuments({ orderId: p.order._id, status: 'accepted' })), 1);
      assert.deepEqual({ ...await facts(contextA), invoices: beforeA.invoices }, beforeA); assert.deepEqual(await facts(contextB), beforeB);
      assert.equal(calls.filter(c => c.path === '/v2/bills/validate' && c.body.reference_code === operationA.reference).length, 1);
    });
    await t.test('una respuesta perdida después de emitir se concilia sin otro POST', async () => {
      const p = await paid(); drop = true; assert.equal((await run()).status, 'retry_wait');
      const op = await scoped(contextA, () => Operation.findOne({ task: p.task._id }).lean()); assert(op.dispatchedAt);
      await scoped(contextA, () => Task.updateOne({ _id: p.task._id }, { $set: { nextAttemptAt: new Date(0) } }));
      assert.equal((await run()).status, 'completed'); assert.equal(calls.filter(c => c.path === '/v2/bills/validate' && c.body.reference_code === op.reference).length, 1);
    });
    await t.test('el segundo negocio usa exclusivamente su cuenta, documentos y numeración', async () => {
      const branch = await scoped(contextB, () => require('../../models/Branch').findOne({ isMain: true }).lean());
      const product = await scoped(contextB, () => require('../../models/Product').findOne({ sku: 'SKU-MANUAL' }).lean());
      const order = await newOrder(actorB, tenantB, branch._id, product); expectStatus(await confirm(actorB, tenantB, order, paymentFor(order)), 201);
      const task = await scoped(contextB, () => Task.findOne({ order: order._id, kind: 'invoice' }).lean()); await focus(contextB, task._id);
      const before = await facts(contextA); assert.equal((await run(tenantB)).status, 'completed');
      const op = await scoped(contextB, () => Operation.findOne({ task: task._id }).lean()); assert(op.number.startsWith('B')); assert.equal(op.rangeId, 201); assert(op.reference.includes(tenantB.id));
      assert.deepEqual(await facts(contextA), before); expectStatus(await api(actorA, tenantA, `/operations/${op._id}/pdf`), 404);
    });
    await t.test('una respuesta fiscal ajena no se acepta y puede conciliarse después', async () => {
      const p = await paid(); corrupt = true; assert.equal((await run()).code, 'FACTUS_REMOTE_IDENTITY_MISMATCH');
      assert.equal(await scoped(contextA, () => Invoice.countDocuments({ orderId: p.order._id, status: 'accepted' })), 0); corrupt = false;
      await scoped(contextA, () => Task.updateOne({ _id: p.task._id }, { $set: { nextAttemptAt: new Date(0) } })); assert.equal((await run()).status, 'completed');
    });
    await t.test('la nota total exige confirmación, conserva la intención y no reembolsa ni repone inventario', async () => {
      const path = `/invoices/${operationA.invoice}/credit-note`, body = { reason: 'Anulación de prueba completa', confirmed: true };
      expectStatus(await api(actorA, tenantA, path, 'POST', { ...body, confirmed: false }), 400); expectStatus(await api(actorB, tenantB, path, 'POST', body), 404);
      expectStatus(await api(actorA, tenantA, path, 'POST', body), 202); expectStatus(await api(actorA, tenantA, path, 'POST', body), 202);
      expectStatus(await api(actorA, tenantA, path, 'POST', { ...body, reason: 'Otro motivo diferente' }), 409);
      const task = await scoped(contextA, () => Task.findOne({ kind: 'credit_note', order: operationA.order }).lean()); await focus(contextA, task._id);
      const before = await facts(contextA); assert.equal((await run()).status, 'completed'); assert.deepEqual(await facts(contextA), before);
      noteOperation = await scoped(contextA, () => Operation.findOne({ task: task._id }).lean()); assert.equal(noteOperation.rangeId, 102);
      assert.equal((await scoped(contextA, () => Invoice.findById(operationA.invoice).lean())).creditNotes.length, 1); assert.equal((await run()).status, 'idle');
    });
    await t.test('PDF y XML requieren documento propio validado y respuesta fiscal íntegra', async () => {
      for (const op of [operationA, noteOperation]) {
        const pdf = await api(actorA, tenantA, `/operations/${op._id}/pdf`); expectStatus(pdf, 200); assert(pdf.data.startsWith('%PDF-'));
        const xml = await api(actorA, tenantA, `/operations/${op._id}/xml`); expectStatus(xml, 200); assert(xml.data.includes('<Invoice>'));
        expectStatus(await api(actorB, tenantB, `/operations/${op._id}/pdf`), 404);
      }
      corrupt = true; expectStatus(await api(actorA, tenantA, `/operations/${operationA._id}/pdf`), 409); corrupt = false;
      expectStatus(await api(actorA, tenantA, `/operations/${operationA._id}/html`), 400);
    });
    await t.test('una emisión ambigua se detiene en cinco intentos y reanudarla solo consulta', async () => {
      const p = await paid(); dropBeforePersist = true;
      for (let i = 1; i <= 5; i++) {
        await scoped(contextA, () => Task.updateOne({ _id: p.task._id }, { $set: { nextAttemptAt: new Date(0) } }));
        assert.equal((await run()).status, i === 5 ? 'dead' : 'retry_wait');
      }
      const op = await scoped(contextA, () => Operation.findOne({ task: p.task._id }).lean());
      const posts = () => calls.filter(c => c.path === '/v2/bills/validate' && c.body.reference_code === op.reference).length;
      assert.equal(posts(), 1); expectStatus(await api(actorA, tenantA, `/jobs/${p.task._id}/retry`, 'POST', {}), 202);
      assert.equal((await run()).code, 'FACTUS_RECONCILIATION_REQUIRED'); assert.equal(posts(), 1);
    });
    await t.test('rotar claves crea otra versión desactivada y conserva el historial cifrado', async () => {
      const old = await scoped(contextA, () => Profile.findOne({ active: true }).select('+credentials').lean());
      const next = expectStatus(await api(actorA, tenantA, '/profile', 'PUT', { revision: 1, issuerNit: old.issuerNit, password: 'password-A-rotated' }), 200).data;
      assert.equal(next.revision, 2); assert.equal(next.enabled, false); assert.equal(next.verifiedAt, null);
      const current = await scoped(contextA, () => Profile.findOne({ active: true }).select('+credentials').lean());
      assert.notEqual(current.credentials.clientSecret, old.credentials.clientSecret);
      assert.equal((await scoped(contextA, () => credentials.open(old))).password, 'password-A');
      assert.equal((await scoped(contextA, () => credentials.open(current))).password, 'password-A-rotated');
      expectStatus(await api(actorA, tenantA, '/verify', 'POST', { revision: 1 }), 409);
      assert.equal((await run()).status, 'not_configured');
    });
    await t.test('dos cambios concurrentes admiten solo una revisión y una configuración activa', async () => {
      const responses = await Promise.all([1, 2].map(() => api(actorA, tenantA, '/profile', 'PUT', { revision: 2, issuerNit: '900000001' })));
      assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]); assert.equal(await scoped(contextA, () => Profile.countDocuments({ active: true })), 1);
      assert.equal(expectStatus(await api(actorA, tenantA, '/profile'), 200).data.revision, 3);
    });
    await t.test('los errores y la auditoría no exponen claves, y las tareas no exponen payloads', async () => {
      rejectAuth = true; const response = await api(actorA, tenantA, '/verify', 'POST', { revision: 3 }); expectStatus(response, 502);
      assert(!JSON.stringify(response).includes('SECRET_FROM_PROVIDER')); rejectAuth = false;
      const gate = require('../../middleware/adminAccessGate'); for (let i = 0; gate.pendingAuditCount() && i < 100; i++) await new Promise(r => setTimeout(r, 10));
      const audits = await scoped(contextA, () => f.Audit.find({ path: { $regex: '/factus/' } }).lean()); assert(audits.length);
      assert(!JSON.stringify(audits).includes('password-A')); assert(!JSON.stringify(audits).includes('secret-A-version'));
      const jobs = expectStatus(await api(actorA, tenantA, '/jobs'), 200).data; assert(jobs.rows.length); assert(!JSON.stringify(jobs).includes('payload'));
      assert(calls.every(c => c.redirect === 'error'));
    });
  } finally {
    for (const ctx of [contextA, contextB]) await scoped(ctx, () => Profile.updateMany({ active: true }, { $set: { enabled: false } }));
    global.fetch = originalFetch;
  }
};
