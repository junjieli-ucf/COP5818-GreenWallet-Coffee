// The Express API. Every balance and total is calculated from ledger_transactions, never stored separately.
const path = require('node:path');
const express = require('express');
const {
  UPGRADE_TYPES, validateEnrollment, validateMockRecord, validateRedemption, parsePositiveId
} = require('./validation');

const PROGRAM_ID = 'energy-savings';

// An error with an HTTP status that is safe to show to the user.
class ApiError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

function createApp(db) {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  // Every statement is prepared with ? placeholders, so request values are only ever bound as data.
  const sql = {
    program: db.prepare('SELECT id, name, description, issue_credits FROM programs WHERE id = ?'),
    residents: db.prepare('SELECT id, display_name AS name, demo_address AS address FROM residents ORDER BY id'),
    resident: db.prepare('SELECT id, display_name AS name, demo_address AS address FROM residents WHERE id = ?'),
    enrollmentSelect: `SELECT e.id, e.resident_id, r.display_name AS resident_name, e.upgrade_type, e.service_zip,
        e.submitted_at, v.source_event_id, v.application_approved, v.installation_confirmed,
        EXISTS (SELECT 1 FROM ledger_transactions l WHERE l.source_event_id = v.source_event_id) AS credits_issued
      FROM enrollments e
      JOIN residents r ON r.id = e.resident_id
      JOIN verification_records v ON v.enrollment_id = e.id`,
    insertEnrollment: db.prepare(
      'INSERT INTO enrollments (resident_id, program_id, upgrade_type, service_zip) VALUES (?, ?, ?, ?)'),
    insertVerification: db.prepare('INSERT INTO verification_records (enrollment_id, source_event_id) VALUES (?, ?)'),
    updateVerification: db.prepare(`UPDATE verification_records
      SET application_approved = ?, installation_confirmed = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE enrollment_id = ?`),
    // The wallet: balance = sum of signed entries = issued - redeemed.
    wallet: db.prepare(`SELECT
        COALESCE(SUM(signed_amount), 0) AS balance_gc,
        COALESCE(SUM(CASE WHEN kind = 'ISSUE' THEN signed_amount END), 0) AS issued_gc,
        COALESCE(SUM(CASE WHEN kind = 'REDEEM' THEN -signed_amount END), 0) AS redeemed_gc
      FROM ledger_transactions WHERE resident_id = ?`),
    residentLedger: db.prepare(`SELECT id, kind, signed_amount, description, created_at,
        SUM(signed_amount) OVER (ORDER BY id) AS balance_after
      FROM ledger_transactions WHERE resident_id = ? ORDER BY id DESC`),
    offers: db.prepare(`SELECT id, title, partner_name, description, cost_gc
      FROM reward_offers WHERE active = 1 ORDER BY cost_gc, id`),
    offer: db.prepare('SELECT id, title, cost_gc, active FROM reward_offers WHERE id = ?'),
    issueForEvent: db.prepare(`SELECT id, kind, signed_amount, source_event_id
      FROM ledger_transactions WHERE kind = 'ISSUE' AND source_event_id = ?`),
    insertIssue: db.prepare(`INSERT INTO ledger_transactions
      (resident_id, kind, signed_amount, source_event_id, description) VALUES (?, 'ISSUE', ?, ?, ?)`),
    insertRedemption: db.prepare('INSERT INTO redemptions (resident_id, offer_id, cost_gc) VALUES (?, ?, ?)'),
    insertRedeem: db.prepare(`INSERT INTO ledger_transactions
      (resident_id, kind, signed_amount, redemption_id, description) VALUES (?, 'REDEEM', ?, ?, ?)`),
    // The program snapshot, calculated from the same ledger as the wallets.
    snapshot: db.prepare(`SELECT
        (SELECT COUNT(*) FROM enrollments) AS participants,
        (SELECT COUNT(*) FROM verification_records
          WHERE application_approved = 1 AND installation_confirmed = 1) AS verified_events,
        (SELECT COALESCE(SUM(signed_amount), 0) FROM ledger_transactions WHERE kind = 'ISSUE') AS credits_issued,
        (SELECT COALESCE(SUM(-signed_amount), 0) FROM ledger_transactions WHERE kind = 'REDEEM') AS credits_redeemed,
        (SELECT COALESCE(SUM(signed_amount), 0) FROM ledger_transactions) AS outstanding_credits`),
    programLedger: db.prepare(`SELECT l.id, l.created_at, l.resident_id, r.display_name AS resident_name,
        l.kind, l.signed_amount, l.description
      FROM ledger_transactions l JOIN residents r ON r.id = l.resident_id ORDER BY l.id DESC`)
  };
  sql.enrollmentByResident = db.prepare(`${sql.enrollmentSelect} WHERE e.resident_id = ? AND e.program_id = ?`);
  sql.enrollmentById = db.prepare(`${sql.enrollmentSelect} WHERE e.id = ?`);
  sql.enrollments = db.prepare(`${sql.enrollmentSelect} ORDER BY e.id`);

  // Turns a database row into the API shape, with real Booleans and a readable upgrade label.
  function presentEnrollment(row) {
    if (!row) return null;
    const approved = Boolean(row.application_approved);
    const installed = Boolean(row.installation_confirmed);
    return {
      id: row.id,
      resident_id: row.resident_id,
      resident_name: row.resident_name,
      upgrade_type: row.upgrade_type,
      upgrade_label: UPGRADE_TYPES[row.upgrade_type],
      service_zip: row.service_zip,
      submitted_at: row.submitted_at,
      source_event_id: row.source_event_id,
      application_approved: approved,
      installation_confirmed: installed,
      verified: approved && installed,
      credits_issued: Boolean(row.credits_issued)
    };
  }

  function requireResident(residentId) {
    const resident = sql.resident.get(residentId);
    if (!resident) throw new ApiError(404, 'Resident not found');
    return resident;
  }

  function requireEnrollmentId(text) {
    const id = parsePositiveId(text);
    if (id === null) throw new ApiError(400, 'Enrollment ID must be a positive integer');
    return id;
  }

  function dashboardFor(residentId) {
    const resident = requireResident(residentId);
    return {
      resident,
      program: sql.program.get(PROGRAM_ID),
      enrollment: presentEnrollment(sql.enrollmentByResident.get(resident.id, PROGRAM_ID)),
      wallet: sql.wallet.get(resident.id),
      ledger: sql.residentLedger.all(resident.id),
      offers: sql.offers.all()
    };
  }

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.get('/api/residents', (_req, res) => {
    res.json({ residents: sql.residents.all(), upgrade_types: UPGRADE_TYPES });
  });

  // Resident wallet: enrollment progress, balance, reward offers, and ledger history.
  app.get('/api/residents/:resident_id/dashboard', (req, res) => {
    res.json(dashboardFor(req.params.resident_id));
  });

  // Enroll: one enrollment per resident. The verification record starts with both checks off.
  app.post('/api/residents/:resident_id/enrollment', (req, res) => {
    const resident = requireResident(req.params.resident_id);
    const { value, error, field } = validateEnrollment(req.body);
    if (error) throw new ApiError(400, error, field);

    db.transaction(() => {
      if (sql.enrollmentByResident.get(resident.id, PROGRAM_ID)) {
        throw new ApiError(409, 'This resident is already enrolled in the Energy Savings Program');
      }
      const result = sql.insertEnrollment.run(resident.id, PROGRAM_ID, value.upgrade_type, value.service_zip);
      const enrollmentId = Number(result.lastInsertRowid);
      sql.insertVerification.run(enrollmentId, `demo-installation-${String(enrollmentId).padStart(4, '0')}`);
    })();

    res.status(201).json({
      enrollment: presentEnrollment(sql.enrollmentByResident.get(resident.id, PROGRAM_ID)),
      message: 'Enrollment submitted'
    });
  });

  // Verify: the coordinator sets the two checks separately.
  app.patch('/api/admin/enrollments/:enrollment_id/mock-record', (req, res) => {
    const enrollmentId = requireEnrollmentId(req.params.enrollment_id);
    const { value, error, field } = validateMockRecord(req.body);
    if (error) throw new ApiError(400, error, field);

    db.transaction(() => {
      const row = sql.enrollmentById.get(enrollmentId);
      if (!row) throw new ApiError(404, 'Enrollment not found');
      const approved = value.application_approved ?? Boolean(row.application_approved);
      const installed = value.installation_confirmed ?? Boolean(row.installation_confirmed);
      const changes = approved !== Boolean(row.application_approved) || installed !== Boolean(row.installation_confirmed);
      // Once credits exist, the checks that justified them must stay as they were.
      if (row.credits_issued && changes) {
        throw new ApiError(409, 'Credits were already issued for this installation, so its checks are locked');
      }
      if (changes) sql.updateVerification.run(Number(approved), Number(installed), enrollmentId);
    })();

    res.json({ enrollment: presentEnrollment(sql.enrollmentById.get(enrollmentId)) });
  });

  // Issue credits: only after both checks, and only once for each installation.
  app.post('/api/admin/enrollments/:enrollment_id/issue', (req, res) => {
    const enrollmentId = requireEnrollmentId(req.params.enrollment_id);

    const result = db.transaction(() => {
      const row = sql.enrollmentById.get(enrollmentId);
      if (!row) throw new ApiError(404, 'Enrollment not found');
      const existing = sql.issueForEvent.get(row.source_event_id);
      // Replay: return the existing entry and add nothing.
      if (existing) return { issuedNow: false, transaction: existing, residentId: row.resident_id };
      if (!row.application_approved || !row.installation_confirmed) {
        throw new ApiError(409, 'Approval and installation confirmation are both required');
      }
      const credits = sql.program.get(PROGRAM_ID).issue_credits;
      sql.insertIssue.run(row.resident_id, credits, row.source_event_id,
        `Verified installation: ${UPGRADE_TYPES[row.upgrade_type]}`);
      return { issuedNow: true, transaction: sql.issueForEvent.get(row.source_event_id), residentId: row.resident_id };
    })();

    res.status(result.issuedNow ? 201 : 200).json({
      issued_now: result.issuedNow,
      transaction: result.transaction,
      balance_gc: sql.wallet.get(result.residentId).balance_gc,
      message: result.issuedNow
        ? `${result.transaction.signed_amount} GC issued`
        : 'Credits were already issued for this installation; nothing was added'
    });
  });

  // Redeem: the balance check and both inserts happen in one transaction, so a wallet cannot be overspent.
  app.post('/api/residents/:resident_id/redemptions', (req, res) => {
    const resident = requireResident(req.params.resident_id);
    const { value, error, field } = validateRedemption(req.body);
    if (error) throw new ApiError(400, error, field);

    const result = db.transaction(() => {
      const offer = sql.offer.get(value.offer_id);
      if (!offer || !offer.active) throw new ApiError(404, 'Reward offer not found');
      const balance = sql.wallet.get(resident.id).balance_gc;
      if (balance < offer.cost_gc) {
        throw new ApiError(409,
          `Insufficient demo credits: ${offer.title} costs ${offer.cost_gc} GC and this wallet has ${balance} GC`);
      }
      const redemptionId = Number(sql.insertRedemption.run(resident.id, offer.id, offer.cost_gc).lastInsertRowid);
      const ledgerId = Number(sql.insertRedeem.run(
        resident.id, -offer.cost_gc, redemptionId, `Reward redeemed: ${offer.title}`).lastInsertRowid);
      return { offer, redemptionId, ledgerId };
    })();

    res.status(201).json({
      redemption: { id: result.redemptionId, offer_id: result.offer.id, cost_gc: result.offer.cost_gc },
      transaction: { id: result.ledgerId, kind: 'REDEEM', signed_amount: -result.offer.cost_gc },
      balance_gc: sql.wallet.get(resident.id).balance_gc,
      message: `${result.offer.title} redeemed for ${result.offer.cost_gc} GC`
    });
  });

  // Coordinator view: program snapshot and the enrollment list.
  app.get('/api/admin/overview', (_req, res) => {
    res.json({
      program: sql.program.get(PROGRAM_ID),
      snapshot: sql.snapshot.get(),
      enrollments: sql.enrollments.all().map(presentEnrollment)
    });
  });

  app.get('/api/admin/ledger', (_req, res) => {
    res.json({ transactions: sql.programLedger.all() });
  });

  // Optional feature from the proposal: download the program ledger as CSV.
  app.get('/api/admin/ledger.csv', (_req, res) => {
    const quote = (value) => `"${String(value).replaceAll('"', '""')}"`;
    const lines = ['id,created_at,resident_id,resident_name,kind,signed_amount_gc,description'];
    for (const row of sql.programLedger.all().reverse()) {
      lines.push([row.id, row.created_at, row.resident_id, quote(row.resident_name),
        row.kind, row.signed_amount, quote(row.description)].join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="greenwallet-ledger.csv"');
    res.send(`${lines.join('\n')}\n`);
  });

  app.use('/api', (_req, _res, next) => next(new ApiError(404, 'API route not found')));
  app.use(express.static(path.join(__dirname, 'public')));

  // One place turns every failure into a JSON response of the form {"error": "..."}.
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ApiError) {
      return res.status(err.status).json(err.field ? { error: err.message, field: err.field } : { error: err.message });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Invalid request' });
    console.error('Unexpected error:', err.message);
    res.status(500).json({ error: 'Unexpected server error' });
  });

  return app;
}

module.exports = { createApp, PROGRAM_ID };
