const path = require('node:path');
const express = require('express');
const { createDatabase, seedDemoData } = require('./db');

class DomainError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function createApp({ db } = {}) {
  if (!db) throw new Error('createApp requires a SQLite database');
  const app = express();
  app.use(express.json());
  const wrap = (payload) => ({ demo: true, synthetic_data: true, ...payload });

  const balanceFor = (residentId) => Number(db.prepare(
    'SELECT COALESCE(SUM(signed_amount), 0) AS balance FROM ledger_transactions WHERE resident_id = ?'
  ).get(residentId).balance);

  const residentExists = (residentId) => {
    if (!db.prepare('SELECT 1 FROM residents WHERE id = ?').get(residentId)) throw new DomainError(404, 'Demo resident not found');
  };

  const dashboardFor = (residentId) => {
    residentExists(residentId);
    const resident = db.prepare('SELECT id, display_name AS name, demo_address AS address FROM residents WHERE id = ?').get(residentId);
    const enrollment = db.prepare(`SELECT e.id, e.status, e.submitted_at,
      v.source_event_id, v.application_approved, v.installation_confirmed
      FROM enrollments e LEFT JOIN verification_records v ON v.enrollment_id = e.id
      WHERE e.resident_id = ? AND e.program_id = 'energy-savings'`).get(residentId);
    const ledger = db.prepare(`SELECT id, kind, signed_amount, source_event_id, redemption_id, created_at, details
      FROM ledger_transactions WHERE resident_id = ? ORDER BY id DESC`).all(residentId).map((row) => ({
        ...row, details: JSON.parse(row.details)
      }));
    const offers = db.prepare(`SELECT id, title, partner_name, description, cost_gc AS cost
      FROM reward_offers WHERE active = 1 ORDER BY cost_gc`).all();
    const redemptions = db.prepare(`SELECT id, offer_id, created_at FROM redemptions
      WHERE resident_id = ? ORDER BY id DESC`).all(residentId);
    const program = db.prepare('SELECT id, name, description FROM programs WHERE id = ?').get('energy-savings');
    return wrap({
      resident, program,
      enrollment: enrollment ? {
        id: enrollment.id, status: enrollment.status, submitted_at: enrollment.submitted_at,
        verification: {
          source_event_id: enrollment.source_event_id,
          application_approved: Boolean(enrollment.application_approved),
          installation_confirmed: Boolean(enrollment.installation_confirmed),
          verified: Boolean(enrollment.application_approved && enrollment.installation_confirmed)
        }
      } : null,
      balance: balanceFor(residentId), ledger, offers, redemptions,
      reward_rule: { issue_credits: 500, assumption: 'Configurable course demo rule' }
    });
  };

  const stats = () => {
    const row = db.prepare(`SELECT
      (SELECT COUNT(DISTINCT resident_id) FROM enrollments) AS participants,
      (SELECT COUNT(*) FROM verification_records WHERE application_approved = 1 AND installation_confirmed = 1) AS verified_events,
      (SELECT COALESCE(SUM(signed_amount), 0) FROM ledger_transactions WHERE kind = 'ISSUE') AS credits_issued,
      (SELECT COALESCE(SUM(-signed_amount), 0) FROM ledger_transactions WHERE kind = 'REDEEM') AS credits_redeemed,
      (SELECT COALESCE(SUM(signed_amount), 0) FROM ledger_transactions) AS outstanding_credits`).get();
    return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
  };

  app.get('/api/health', (_req, res) => res.json(wrap({ status: 'ok' })));
  app.get('/api/residents', (_req, res) => {
    const residents = db.prepare('SELECT id, display_name AS name, demo_address AS address FROM residents ORDER BY id').all();
    res.json(wrap({ residents }));
  });
  app.get('/api/residents/:resident_id/dashboard', (req, res) => res.json(dashboardFor(req.params.resident_id)));

  app.post('/api/residents/:resident_id/enrollment', (req, res) => {
    residentExists(req.params.resident_id);
    const transaction = db.transaction(() => {
      const existing = db.prepare(`SELECT id, status FROM enrollments WHERE resident_id = ? AND program_id = 'energy-savings'`).get(req.params.resident_id);
      if (existing) {
        if (existing.status === 'draft') db.prepare(`UPDATE enrollments SET status = 'submitted', submitted_at = CURRENT_TIMESTAMP WHERE id = ?`).run(existing.id);
        return db.prepare(`SELECT id, status, submitted_at FROM enrollments WHERE id = ?`).get(existing.id);
      }
      const result = db.prepare(`INSERT INTO enrollments (resident_id, program_id, status) VALUES (?, 'energy-savings', 'submitted')`).run(req.params.resident_id);
      db.prepare(`INSERT INTO verification_records (enrollment_id, source_event_id) VALUES (?, ?)`).run(result.lastInsertRowid, `demo-installation-${String(result.lastInsertRowid).padStart(4, '0')}`);
      return db.prepare('SELECT id, status, submitted_at FROM enrollments WHERE id = ?').get(result.lastInsertRowid);
    });
    const enrollment = transaction();
    res.json(wrap({ enrollment: dashboardFor(req.params.resident_id).enrollment }));
  });

  app.patch('/api/admin/enrollments/:enrollment_id/mock-record', (req, res) => {
    const enrollmentId = Number(req.params.enrollment_id);
    if (!Number.isInteger(enrollmentId)) throw new DomainError(404, 'Demo enrollment not found');
    const hasApproval = Object.hasOwn(req.body || {}, 'application_approved');
    const hasInstallation = Object.hasOwn(req.body || {}, 'installation_confirmed');
    if (!hasApproval && !hasInstallation) throw new DomainError(400, 'Provide at least one mock record field');
    for (const key of ['application_approved', 'installation_confirmed']) {
      if (Object.hasOwn(req.body || {}, key) && typeof req.body[key] !== 'boolean') throw new DomainError(400, `${key} must be true or false`);
    }
    const update = db.transaction(() => {
      const record = db.prepare(`SELECT e.id, e.resident_id, e.status, v.source_event_id,
        v.application_approved, v.installation_confirmed FROM enrollments e
        JOIN verification_records v ON v.enrollment_id = e.id WHERE e.id = ?`).get(enrollmentId);
      if (!record) throw new DomainError(404, 'Demo enrollment not found');
      if (record.status === 'draft') throw new DomainError(409, 'Submit the demo enrollment before changing its mock record');
      const issued = db.prepare(`SELECT 1 FROM ledger_transactions WHERE kind = 'ISSUE' AND source_event_id = ?`).get(record.source_event_id);
      const wouldChange = (hasApproval && Number(req.body.application_approved) !== record.application_approved)
        || (hasInstallation && Number(req.body.installation_confirmed) !== record.installation_confirmed);
      if (issued && wouldChange) throw new DomainError(409, 'Issued mock record is locked for auditability');
      const approved = hasApproval ? Number(req.body.application_approved) : record.application_approved;
      const installed = hasInstallation ? Number(req.body.installation_confirmed) : record.installation_confirmed;
      db.prepare(`UPDATE verification_records SET application_approved = ?, installation_confirmed = ?, updated_at = CURRENT_TIMESTAMP WHERE enrollment_id = ?`)
        .run(approved, installed, enrollmentId);
      if (hasApproval) db.prepare('UPDATE enrollments SET status = ? WHERE id = ?').run(approved ? 'approved' : 'submitted', enrollmentId);
    });
    update();
    const record = db.prepare(`SELECT application_approved, installation_confirmed FROM verification_records WHERE enrollment_id = ?`).get(enrollmentId);
    res.json(wrap({ enrollment: { id: enrollmentId, verification: {
      application_approved: Boolean(record.application_approved),
      installation_confirmed: Boolean(record.installation_confirmed),
      verified: Boolean(record.application_approved && record.installation_confirmed)
    } } }));
  });

  app.post('/api/admin/enrollments/:enrollment_id/issue', (req, res) => {
    const enrollmentId = Number(req.params.enrollment_id);
    const transaction = db.transaction(() => {
      const enrollment = db.prepare(`SELECT e.id, e.resident_id, e.status, v.source_event_id,
        v.application_approved, v.installation_confirmed FROM enrollments e
        JOIN verification_records v ON v.enrollment_id = e.id WHERE e.id = ?`).get(enrollmentId);
      if (!enrollment) throw new DomainError(404, 'Demo enrollment not found');
      if (enrollment.status === 'draft') throw new DomainError(409, 'Submit the demo enrollment before issuing credits');
      const existing = db.prepare(`SELECT * FROM ledger_transactions WHERE kind = 'ISSUE' AND source_event_id = ?`).get(enrollment.source_event_id);
      if (existing) return { row: existing, created: false };
      if (!enrollment.application_approved || !enrollment.installation_confirmed) {
        throw new DomainError(409, 'Approval and installation confirmation are both required');
      }
      const inserted = db.prepare(`INSERT INTO ledger_transactions
        (resident_id, kind, signed_amount, source_event_id, details) VALUES (?, 'ISSUE', 500, ?, ?)`)
        .run(enrollment.resident_id, enrollment.source_event_id, JSON.stringify({ rule: 'application approved + installation confirmed', demo: true }));
      return { row: db.prepare('SELECT * FROM ledger_transactions WHERE id = ?').get(inserted.lastInsertRowid), created: true };
    });
    const result = transaction();
    const row = result.row;
    res.json(wrap({
      transaction: { id: row.id, kind: row.kind, signed_amount: row.signed_amount, source_event_id: row.source_event_id },
      issued_now: result.created,
      balance: balanceFor(db.prepare('SELECT resident_id FROM enrollments WHERE id = ?').get(enrollmentId).resident_id),
      message: result.created ? '500 demo credits issued' : 'Already issued; no duplicate credits'
    }));
  });

  app.post('/api/residents/:resident_id/redemptions', (req, res) => {
    const residentId = req.params.resident_id;
    if (!req.body || typeof req.body.offer_id !== 'string' || !req.body.offer_id) throw new DomainError(400, 'offer_id is required');
    const transaction = db.transaction(() => {
      residentExists(residentId);
      const offer = db.prepare('SELECT id, title, cost_gc, active FROM reward_offers WHERE id = ?').get(req.body.offer_id);
      if (!offer || !offer.active) throw new DomainError(404, 'Demo offer not found');
      const balance = balanceFor(residentId);
      if (balance < offer.cost_gc) throw new DomainError(409, 'Insufficient demo credits');
      const redemption = db.prepare('INSERT INTO redemptions (resident_id, offer_id) VALUES (?, ?)').run(residentId, offer.id);
      const entry = db.prepare(`INSERT INTO ledger_transactions
        (resident_id, kind, signed_amount, redemption_id, details) VALUES (?, 'REDEEM', ?, ?, ?)`)
        .run(residentId, -offer.cost_gc, redemption.lastInsertRowid, JSON.stringify({ offer_id: offer.id, title: offer.title, simulated_partner: true, demo: true }));
      return { redemptionId: redemption.lastInsertRowid, ledgerId: entry.lastInsertRowid, balance: balanceFor(residentId) };
    });
    const result = transaction();
    res.json(wrap({
      redemption: { id: result.redemptionId, offer_id: req.body.offer_id },
      transaction: { id: result.ledgerId, kind: 'REDEEM', signed_amount: -300 },
      balance: result.balance
    }));
  });

  app.get('/api/admin/overview', (_req, res) => {
    const enrollments = db.prepare(`SELECT e.id, e.resident_id, r.display_name AS resident_name, e.status, e.submitted_at,
      v.application_approved, v.installation_confirmed, v.source_event_id,
      EXISTS(SELECT 1 FROM ledger_transactions l WHERE l.kind = 'ISSUE' AND l.source_event_id = v.source_event_id) AS credits_issued
      FROM enrollments e JOIN residents r ON r.id = e.resident_id
      LEFT JOIN verification_records v ON v.enrollment_id = e.id ORDER BY e.id`).all().map((row) => ({
        ...row,
        verification: {
          application_approved: Boolean(row.application_approved),
          installation_confirmed: Boolean(row.installation_confirmed),
          verified: Boolean(row.application_approved && row.installation_confirmed)
        },
        credits_issued: Boolean(row.credits_issued)
      }));
    res.json(wrap({
      disclaimer: 'Mock program records. No government integration or production authentication.',
      stats: stats(), reward_rule: { issue_credits: 500 }, enrollments
    }));
  });

  app.use('/api', (_req, _res, next) => next(new DomainError(404, 'API route not found')));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use((error, _req, res, _next) => {
    if (error instanceof SyntaxError && 'body' in error) return res.status(400).json({ detail: 'Invalid JSON body', demo: true, synthetic_data: true });
    const status = error.status || 500;
    res.status(status).json({ detail: status === 500 ? 'Unexpected demo error' : error.message, demo: true, synthetic_data: true });
  });
  return app;
}

if (require.main === module) {
  const db = createDatabase();
  seedDemoData(db);
  const app = createApp({ db });
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '127.0.0.1', () => console.log(`GreenWallet COP5818 demo ready at http://127.0.0.1:${port}`));
}

module.exports = { createApp, DomainError };
