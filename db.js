const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = process.env.DATABASE_PATH || path.join(DATA_DIR, 'greenwallet.db');

const schema = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS programs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS residents (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  demo_address TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id TEXT NOT NULL REFERENCES residents(id),
  program_id TEXT NOT NULL REFERENCES programs(id),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('draft','submitted','approved')),
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (resident_id, program_id)
);
CREATE TABLE IF NOT EXISTS verification_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enrollment_id INTEGER NOT NULL UNIQUE REFERENCES enrollments(id),
  source_event_id TEXT NOT NULL UNIQUE,
  application_approved INTEGER NOT NULL DEFAULT 0 CHECK (application_approved IN (0,1)),
  installation_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (installation_confirmed IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reward_offers (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  partner_name TEXT NOT NULL,
  description TEXT NOT NULL,
  cost_gc INTEGER NOT NULL CHECK (cost_gc > 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);
CREATE TABLE IF NOT EXISTS redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id TEXT NOT NULL REFERENCES residents(id),
  offer_id TEXT NOT NULL REFERENCES reward_offers(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ledger_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id TEXT NOT NULL REFERENCES residents(id),
  kind TEXT NOT NULL CHECK (kind IN ('ISSUE','REDEEM')),
  signed_amount INTEGER NOT NULL CHECK (signed_amount != 0),
  source_event_id TEXT UNIQUE,
  redemption_id INTEGER UNIQUE REFERENCES redemptions(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  details TEXT NOT NULL DEFAULT '{}',
  CHECK ((kind = 'ISSUE' AND signed_amount > 0 AND source_event_id IS NOT NULL AND redemption_id IS NULL)
      OR (kind = 'REDEEM' AND signed_amount < 0 AND source_event_id IS NULL AND redemption_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ledger_resident ON ledger_transactions(resident_id, id DESC);
`;

function createDatabase(filePath = DB_PATH) {
  if (filePath !== ':memory:') fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.exec(schema);
  return db;
}

function clearDatabase(db) {
  db.exec(`
    DROP TABLE IF EXISTS ledger_transactions;
    DROP TABLE IF EXISTS redemptions;
    DROP TABLE IF EXISTS reward_offers;
    DROP TABLE IF EXISTS verification_records;
    DROP TABLE IF EXISTS enrollments;
    DROP TABLE IF EXISTS residents;
    DROP TABLE IF EXISTS programs;
  `);
  db.exec(schema);
}

function seedDemoData(db) {
  const hasResidents = db.prepare('SELECT 1 FROM residents LIMIT 1').get();
  if (hasResidents) return false;

  const seed = db.transaction(() => {
    db.prepare('INSERT INTO programs (id, name, description) VALUES (?, ?, ?)').run(
      'energy-savings',
      'Energy Savings Program',
      'A fictional demo program that rewards verified home energy improvements.'
    );

    const insertResident = db.prepare('INSERT INTO residents (id, display_name, demo_address) VALUES (?, ?, ?)');
    const insertEnrollment = db.prepare('INSERT INTO enrollments (resident_id, program_id, status) VALUES (?, ?, ?)');
    const insertVerification = db.prepare(`INSERT INTO verification_records
      (enrollment_id, source_event_id, application_approved, installation_confirmed) VALUES (?, ?, ?, ?)`);

    for (let n = 1; n <= 12; n += 1) {
      const id = `demo-${String(n).padStart(3, '0')}`;
      insertResident.run(id, `Demo Resident ${String(n).padStart(2, '0')}`, `${100 + n} Sample Garden Way, Orlando, FL`);
      if (n === 12) continue;
      const approved = [1, 2, 4, 6, 8, 9, 11].includes(n) ? 1 : 0;
      const installed = [2, 4, 6, 8].includes(n) ? 1 : 0;
      const status = n === 3 ? 'draft' : (approved ? 'approved' : 'submitted');
      const enrollment = insertEnrollment.run(id, 'energy-savings', status);
      insertVerification.run(enrollment.lastInsertRowid, `demo-installation-${String(enrollment.lastInsertRowid).padStart(4, '0')}`, approved, installed);
    }

    db.prepare(`INSERT INTO reward_offers (id, title, partner_name, description, cost_gc) VALUES
      ('coffee-300', 'Free coffee', 'Orlando Roast Lab', 'One complimentary regular coffee from a participating local café.', 300),
      ('bike-650', 'Bike care workshop', 'Cycle Orlando', 'A simulated pass for a neighborhood bicycle maintenance workshop.', 650)` ).run();

    const enrollment2 = db.prepare('SELECT id FROM enrollments WHERE resident_id = ?').get('demo-002');
    const sourceEvent = db.prepare('SELECT source_event_id FROM verification_records WHERE enrollment_id = ?').get(enrollment2.id).source_event_id;
    db.prepare(`INSERT INTO ledger_transactions
      (resident_id, kind, signed_amount, source_event_id, details) VALUES (?, 'ISSUE', 500, ?, ?)`)
      .run('demo-002', sourceEvent, JSON.stringify({ rule: 'application approved + installation confirmed', demo: true }));
    const redemption = db.prepare('INSERT INTO redemptions (resident_id, offer_id) VALUES (?, ?)').run('demo-002', 'coffee-300');
    db.prepare(`INSERT INTO ledger_transactions
      (resident_id, kind, signed_amount, redemption_id, details) VALUES (?, 'REDEEM', -300, ?, ?)`)
      .run('demo-002', redemption.lastInsertRowid, JSON.stringify({ offer_id: 'coffee-300', simulated_partner: true, demo: true }));
  });
  seed();
  return true;
}

module.exports = { DB_PATH, createDatabase, clearDatabase, seedDemoData };
