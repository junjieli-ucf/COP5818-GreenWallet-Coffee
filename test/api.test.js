// API tests: real HTTP requests against the Express app with a fresh sample database for each test.
// Run with: npm test
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase, resetDatabase } = require('../db');
const { createApp } = require('../app');

let db;
let server;
let baseUrl;

async function startApp(filePath = ':memory:') {
  db = openDatabase(filePath);
  server = createApp(db).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

async function stopApp() {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
  db.close();
}

async function call(method, route, body, rawBody) {
  const options = { method, headers: {} };
  if (body !== undefined || rawBody !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = rawBody ?? JSON.stringify(body);
  }
  const response = await fetch(baseUrl + route, options);
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* Not JSON, for example the CSV export. */ }
  return { status: response.status, data, text, type: response.headers.get('content-type') || '' };
}

const snapshot = async () => (await call('GET', '/api/admin/overview')).data.snapshot;
const wallet = async (residentId) => (await call('GET', `/api/residents/${residentId}/dashboard`)).data;
const ledgerCount = () => db.prepare('SELECT COUNT(*) AS n FROM ledger_transactions').get().n;

// Resident 01 main workflow: confirm installation, issue credits, redeem a coffee.
async function runMainWorkflow() {
  await call('PATCH', '/api/admin/enrollments/1/mock-record', { installation_confirmed: true });
  await call('POST', '/api/admin/enrollments/1/issue');
  return call('POST', '/api/residents/demo-001/redemptions', { offer_id: 'coffee-300' });
}

beforeEach(() => startApp());
afterEach(() => stopApp());

test('sample data starts at 500 GC issued, 300 GC redeemed, 200 GC outstanding', async () => {
  assert.deepEqual(await snapshot(), {
    participants: 3, verified_events: 1, credits_issued: 500, credits_redeemed: 300, outstanding_credits: 200
  });
  const residents = await call('GET', '/api/residents');
  assert.equal(residents.status, 200);
  assert.equal(residents.data.residents.length, 4);
  assert.deepEqual((await wallet('demo-002')).wallet, { balance_gc: 200, issued_gc: 500, redeemed_gc: 300 });
});

test('main workflow: verify, issue 500 GC, redeem 300 GC, wallet shows 200 GC', async () => {
  const patched = await call('PATCH', '/api/admin/enrollments/1/mock-record', { installation_confirmed: true });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.enrollment.verified, true);

  const issued = await call('POST', '/api/admin/enrollments/1/issue');
  assert.equal(issued.status, 201);
  assert.equal(issued.data.issued_now, true);
  assert.equal(issued.data.transaction.signed_amount, 500);
  assert.equal(issued.data.balance_gc, 500);

  const redeemed = await call('POST', '/api/residents/demo-001/redemptions', { offer_id: 'coffee-300' });
  assert.equal(redeemed.status, 201);
  assert.equal(redeemed.data.transaction.signed_amount, -300);
  assert.equal(redeemed.data.balance_gc, 200); // 500 - 300

  const dashboard = await wallet('demo-001');
  assert.deepEqual(dashboard.wallet, { balance_gc: 200, issued_gc: 500, redeemed_gc: 300 });
  assert.deepEqual(dashboard.ledger.map((row) => [row.kind, row.signed_amount, row.balance_after]),
    [['REDEEM', -300, 200], ['ISSUE', 500, 500]]);
  assert.equal(dashboard.enrollment.credits_issued, true);

  // Program totals include the sample data: 500 + 500, 300 + 300, and 1,000 - 600.
  assert.deepEqual(await snapshot(), {
    participants: 3, verified_events: 2, credits_issued: 1000, credits_redeemed: 600, outstanding_credits: 400
  });
});

test('issuing again for the same installation adds nothing', async () => {
  await call('PATCH', '/api/admin/enrollments/1/mock-record', { installation_confirmed: true });
  const first = await call('POST', '/api/admin/enrollments/1/issue');
  const second = await call('POST', '/api/admin/enrollments/1/issue');
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(second.data.issued_now, false);
  assert.equal(second.data.transaction.id, first.data.transaction.id);
  const dashboard = await wallet('demo-001');
  assert.equal(dashboard.wallet.balance_gc, 500);
  assert.equal(dashboard.ledger.filter((row) => row.kind === 'ISSUE').length, 1);
  assert.equal((await snapshot()).credits_issued, 1000);
});

test('issuing requires both checks and changes nothing when rejected', async () => {
  const before = ledgerCount();
  const neither = await call('POST', '/api/admin/enrollments/3/issue');
  assert.equal(neither.status, 409);
  assert.equal(neither.data.error, 'Approval and installation confirmation are both required');

  await call('PATCH', '/api/admin/enrollments/3/mock-record', { application_approved: true });
  const approvalOnly = await call('POST', '/api/admin/enrollments/3/issue');
  assert.equal(approvalOnly.status, 409);

  await call('PATCH', '/api/admin/enrollments/3/mock-record',
    { application_approved: false, installation_confirmed: true });
  const installationOnly = await call('POST', '/api/admin/enrollments/3/issue');
  assert.equal(installationOnly.status, 409);

  assert.equal(ledgerCount(), before);
  assert.equal((await wallet('demo-003')).wallet.balance_gc, 0);
});

test('verification checks are locked after credits are issued', async () => {
  const change = await call('PATCH', '/api/admin/enrollments/2/mock-record', { installation_confirmed: false });
  assert.equal(change.status, 409);
  assert.match(change.data.error, /locked/);
  const same = await call('PATCH', '/api/admin/enrollments/2/mock-record', { installation_confirmed: true });
  assert.equal(same.status, 200);
  assert.equal((await snapshot()).verified_events, 1);
});

test('enrollment: a required field left empty is rejected and nothing is saved', async () => {
  const noUpgrade = await call('POST', '/api/residents/demo-004/enrollment', { upgrade_type: '', service_zip: '32801' });
  assert.equal(noUpgrade.status, 400);
  assert.deepEqual(noUpgrade.data, { error: 'Choose an upgrade type', field: 'upgrade_type' });
  const noZip = await call('POST', '/api/residents/demo-004/enrollment', { upgrade_type: 'duct-sealing', service_zip: '' });
  assert.equal(noZip.status, 400);
  assert.deepEqual(noZip.data, { error: 'Enter the service ZIP code', field: 'service_zip' });
  const empty = await call('POST', '/api/residents/demo-004/enrollment', {});
  assert.equal(empty.status, 400);
  assert.equal((await snapshot()).participants, 3);
  assert.equal((await wallet('demo-004')).enrollment, null);
});

test('enrollment: invalid values and ZIP codes outside 32801-32899 are rejected', async () => {
  const cases = [
    [{ upgrade_type: 'solar-roof', service_zip: '32801' }, 'upgrade_type'],
    [{ upgrade_type: 'duct-sealing', service_zip: '3280' }, 'service_zip'],
    [{ upgrade_type: 'duct-sealing', service_zip: '3280A' }, 'service_zip'],
    [{ upgrade_type: 'duct-sealing', service_zip: '32800' }, 'service_zip'],
    [{ upgrade_type: 'duct-sealing', service_zip: '32900' }, 'service_zip'],
    [{ upgrade_type: 'duct-sealing', service_zip: '90210' }, 'service_zip']
  ];
  for (const [body, field] of cases) {
    const response = await call('POST', '/api/residents/demo-004/enrollment', body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.data.field, field);
  }
  assert.equal((await snapshot()).participants, 3);
});

test('enrollment: valid input at the upper ZIP limit is saved once', async () => {
  const body = { upgrade_type: 'duct-sealing', service_zip: '32899' };
  const created = await call('POST', '/api/residents/demo-004/enrollment', body);
  assert.equal(created.status, 201);
  assert.equal(created.data.enrollment.upgrade_label, 'Duct sealing');
  assert.equal(created.data.enrollment.service_zip, '32899');
  assert.equal(created.data.enrollment.application_approved, false);
  assert.equal(created.data.enrollment.installation_confirmed, false);

  const duplicate = await call('POST', '/api/residents/demo-004/enrollment', body);
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.data.error, /already enrolled/);
  assert.equal((await snapshot()).participants, 4);
});

test('redeeming with too few credits is rejected and changes nothing', async () => {
  const before = await wallet('demo-002');
  const rejected = await call('POST', '/api/residents/demo-002/redemptions', { offer_id: 'coffee-300' });
  assert.equal(rejected.status, 409);
  assert.match(rejected.data.error, /^Insufficient demo credits/);
  assert.deepEqual(await wallet('demo-002'), before);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM redemptions').get().n, 1);
  assert.deepEqual(await snapshot(), {
    participants: 3, verified_events: 1, credits_issued: 500, credits_redeemed: 300, outstanding_credits: 200
  });
});

test('boundary: a balance exactly equal to the cost is accepted and leaves 0 GC', async () => {
  const exact = await call('POST', '/api/residents/demo-002/redemptions', { offer_id: 'cup-200' });
  assert.equal(exact.status, 201);
  assert.equal(exact.data.balance_gc, 0); // 200 - 200
  assert.deepEqual((await wallet('demo-002')).wallet, { balance_gc: 0, issued_gc: 500, redeemed_gc: 500 });

  const empty = await call('POST', '/api/residents/demo-002/redemptions', { offer_id: 'cup-200' });
  assert.equal(empty.status, 409);
  assert.equal((await wallet('demo-002')).wallet.balance_gc, 0);
  assert.equal((await snapshot()).outstanding_credits, 0);
});

test('missing records return 404 and invalid requests return 400, always as JSON', async () => {
  const cases = [
    ['GET', '/api/residents/demo-999/dashboard', undefined, 404, 'Resident not found'],
    ['POST', '/api/residents/demo-999/enrollment', { upgrade_type: 'duct-sealing', service_zip: '32801' }, 404, 'Resident not found'],
    ['POST', '/api/residents/demo-999/redemptions', { offer_id: 'coffee-300' }, 404, 'Resident not found'],
    ['POST', '/api/residents/demo-002/redemptions', { offer_id: 'yacht-9000' }, 404, 'Reward offer not found'],
    ['POST', '/api/residents/demo-002/redemptions', {}, 400, 'offer_id is required'],
    ['POST', '/api/admin/enrollments/999/issue', undefined, 404, 'Enrollment not found'],
    ['PATCH', '/api/admin/enrollments/999/mock-record', { installation_confirmed: true }, 404, 'Enrollment not found'],
    ['POST', '/api/admin/enrollments/abc/issue', undefined, 400, 'Enrollment ID must be a positive integer'],
    ['POST', '/api/admin/enrollments/0/issue', undefined, 400, 'Enrollment ID must be a positive integer'],
    ['PATCH', '/api/admin/enrollments/1.5/mock-record', { installation_confirmed: true }, 400, 'Enrollment ID must be a positive integer'],
    ['PATCH', '/api/admin/enrollments/1/mock-record', { installation_confirmed: 'yes' }, 400, 'installation_confirmed must be true or false'],
    ['PATCH', '/api/admin/enrollments/1/mock-record', {}, 400, 'Provide application_approved, installation_confirmed, or both'],
    ['GET', '/api/no-such-route', undefined, 404, 'API route not found']
  ];
  const before = ledgerCount();
  for (const [method, route, body, status, error] of cases) {
    const response = await call(method, route, body);
    assert.equal(response.status, status, `${method} ${route}`);
    assert.equal(response.data.error, error, `${method} ${route}`);
    assert.match(response.type, /application\/json/);
  }
  const malformed = await call('POST', '/api/residents/demo-002/redemptions', undefined, '{"offer_id": ');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.data.error, 'Request body is not valid JSON');
  assert.equal(ledgerCount(), before);
});

test('the ledger can be listed and exported as CSV', async () => {
  await runMainWorkflow();
  const list = await call('GET', '/api/admin/ledger');
  assert.deepEqual(list.data.transactions.map((row) => row.signed_amount), [-300, 500, -300, 500]);
  const csv = await call('GET', '/api/admin/ledger.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.type, /text\/csv/);
  const lines = csv.text.trim().split('\n');
  assert.equal(lines[0], 'id,created_at,resident_id,resident_name,kind,signed_amount_gc,description');
  assert.equal(lines.length, 5);
  assert.match(lines[4], /^4,.*,demo-001,"Demo Resident 01",REDEEM,-300,"Reward redeemed: Free coffee"$/);
});

test('records and totals remain after the application restarts', async () => {
  await stopApp();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'greenwallet-test-'));
  const filePath = path.join(folder, 'restart.db');
  try {
    await startApp(filePath);
    await runMainWorkflow();
    await stopApp(); // Closes the server and the database file.

    await startApp(filePath); // A new server process would open the same file.
    assert.deepEqual((await wallet('demo-001')).wallet, { balance_gc: 200, issued_gc: 500, redeemed_gc: 300 });
    assert.deepEqual(await snapshot(), {
      participants: 3, verified_events: 2, credits_issued: 1000, credits_redeemed: 600, outstanding_credits: 400
    });
    // Opening an existing database must not insert the sample data again.
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM residents').get().n, 4);
    assert.equal(ledgerCount(), 4);
  } finally {
    await stopApp();
    fs.rmSync(folder, { recursive: true, force: true });
    await startApp(); // afterEach expects a running app.
  }
});

test('database rules reject bad rows even without the API', () => {
  const insertLedger = db.prepare(`INSERT INTO ledger_transactions
    (resident_id, kind, signed_amount, source_event_id, redemption_id, description) VALUES (?, ?, ?, ?, ?, 'test')`);
  // A second ISSUE for an installation that already earned credits.
  assert.throws(() => insertLedger.run('demo-002', 'ISSUE', 500, 'demo-installation-0002', null), /UNIQUE/);
  // An ISSUE must be positive, and a REDEEM must belong to a redemption.
  assert.throws(() => insertLedger.run('demo-001', 'ISSUE', -500, 'demo-installation-0001', null), /CHECK/);
  assert.throws(() => insertLedger.run('demo-001', 'REDEEM', -300, null, null), /CHECK/);
  assert.throws(() => insertLedger.run('demo-001', 'ISSUE', 12.5, 'demo-installation-0001', null), /CHECK/);
  assert.throws(() => insertLedger.run('demo-999', 'ISSUE', 500, 'demo-installation-0001', null), /FOREIGN KEY/);
  const insertEnrollment = db.prepare(`INSERT INTO enrollments
    (resident_id, program_id, upgrade_type, service_zip) VALUES (?, 'energy-savings', ?, ?)`);
  assert.throws(() => insertEnrollment.run('demo-001', 'duct-sealing', '32801'), /UNIQUE/);
  assert.throws(() => insertEnrollment.run('demo-004', 'duct-sealing', '32900'), /CHECK/);
  assert.throws(() => insertEnrollment.run('demo-004', 'solar-roof', '32801'), /CHECK/);
});

test('resetting the database restores the sample data', async () => {
  await runMainWorkflow();
  resetDatabase(db);
  assert.deepEqual(await snapshot(), {
    participants: 3, verified_events: 1, credits_issued: 500, credits_redeemed: 300, outstanding_credits: 200
  });
  assert.equal((await wallet('demo-001')).wallet.balance_gc, 0);
});
