const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { createDatabase, seedDemoData } = require('../db');
const { createApp } = require('../server');

let db;
let app;
beforeEach(() => {
  db = createDatabase(':memory:');
  seedDemoData(db);
  app = createApp({ db });
});
afterEach(() => db.close());

test('seeded overview is ledger-derived and clearly marked synthetic', async () => {
  const response = await request(app).get('/api/admin/overview').expect(200);
  assert.equal(response.body.demo, true);
  assert.equal(response.body.synthetic_data, true);
  assert.deepEqual(response.body.stats, {
    participants: 11, verified_events: 4, credits_issued: 500,
    credits_redeemed: 300, outstanding_credits: 200
  });
});

test('issuance requires both checks and is idempotent for an installation', async () => {
  await request(app).post('/api/admin/enrollments/1/issue').expect(409);
  const patch = await request(app).patch('/api/admin/enrollments/1/mock-record')
    .send({ installation_confirmed: true }).expect(200);
  assert.equal(patch.body.enrollment.verification.verified, true);

  const first = await request(app).post('/api/admin/enrollments/1/issue').expect(200);
  const second = await request(app).post('/api/admin/enrollments/1/issue').expect(200);
  assert.equal(first.body.issued_now, true);
  assert.equal(second.body.issued_now, false);
  const wallet = await request(app).get('/api/residents/demo-001/dashboard').expect(200);
  assert.equal(wallet.body.balance, 500);
  assert.equal(wallet.body.ledger.filter((entry) => entry.kind === 'ISSUE').length, 1);
});

test('a new 300 GC coffee redemption changes both the wallet and program totals', async () => {
  await request(app).patch('/api/admin/enrollments/1/mock-record').send({ installation_confirmed: true }).expect(200);
  await request(app).post('/api/admin/enrollments/1/issue').expect(200);
  const redeemed = await request(app).post('/api/residents/demo-001/redemptions')
    .send({ offer_id: 'coffee-300' }).expect(200);
  assert.equal(redeemed.body.balance, 200);

  const wallet = await request(app).get('/api/residents/demo-001/dashboard').expect(200);
  assert.equal(wallet.body.balance, 200);
  assert.equal(wallet.body.ledger.filter((entry) => entry.kind === 'REDEEM').length, 1);
  const overview = await request(app).get('/api/admin/overview').expect(200);
  assert.deepEqual(overview.body.stats, {
    participants: 11, verified_events: 5, credits_issued: 1000,
    credits_redeemed: 600, outstanding_credits: 400
  });
});

test('insufficient balance rejects coffee redemption without changing records', async () => {
  await request(app).post('/api/residents/demo-002/redemptions')
    .send({ offer_id: 'coffee-300' }).expect(409);
  const wallet = await request(app).get('/api/residents/demo-002/dashboard').expect(200);
  assert.equal(wallet.body.balance, 200);
  assert.equal(wallet.body.redemptions.length, 1);
  assert.equal(wallet.body.ledger.filter((entry) => entry.kind === 'REDEEM').length, 1);
});

test('resident enrollment can be submitted once and is persisted after reopening SQLite', async () => {
  const submitted = await request(app).post('/api/residents/demo-012/enrollment').expect(200);
  const repeated = await request(app).post('/api/residents/demo-012/enrollment').expect(200);
  assert.equal(submitted.body.enrollment.id, repeated.body.enrollment.id);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'greenwallet-'));
  const filePath = path.join(tempDir, 'persistent.db');
  const persistent = createDatabase(filePath);
  seedDemoData(persistent);
  persistent.prepare(`UPDATE verification_records SET installation_confirmed = 1 WHERE enrollment_id = 1`).run();
  persistent.prepare(`INSERT INTO ledger_transactions (resident_id,kind,signed_amount,source_event_id,details)
    VALUES ('demo-001','ISSUE',500,'demo-installation-0001','{}')`).run();
  persistent.close();
  const reopened = createDatabase(filePath);
  assert.equal(Number(reopened.prepare(`SELECT SUM(signed_amount) AS amount FROM ledger_transactions WHERE resident_id='demo-001'`).get().amount), 500);
  reopened.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('unknown resident and malformed mock-record requests return clear client errors', async () => {
  await request(app).get('/api/residents/nobody/dashboard').expect(404);
  const malformed = await request(app).patch('/api/admin/enrollments/1/mock-record')
    .send({ installation_confirmed: 'yes' }).expect(400);
  assert.match(malformed.body.detail, /true or false/);
});
