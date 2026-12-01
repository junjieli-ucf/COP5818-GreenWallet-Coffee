-- GreenWallet Orlando: SQLite schema.
-- Green Credits (GC) are the only unit. Every amount is a whole-number INTEGER, so no rounding is needed.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS programs (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  -- Credits issued once for each verified installation.
  issue_credits INTEGER NOT NULL CHECK (typeof(issue_credits) = 'integer' AND issue_credits > 0)
);

CREATE TABLE IF NOT EXISTS residents (
  id           TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  demo_address TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS enrollments (
  id           INTEGER PRIMARY KEY,
  resident_id  TEXT NOT NULL REFERENCES residents(id),
  program_id   TEXT NOT NULL REFERENCES programs(id),
  upgrade_type TEXT NOT NULL CHECK (upgrade_type IN
                 ('smart-thermostat', 'attic-insulation', 'heat-pump-water-heater', 'duct-sealing')),
  -- Program service area: ZIP codes 32801 to 32899.
  service_zip  TEXT NOT NULL CHECK (service_zip GLOB '328[0-9][0-9]' AND service_zip <> '32800'),
  submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  -- A resident can enroll in a program only once.
  UNIQUE (resident_id, program_id)
);

CREATE TABLE IF NOT EXISTS verification_records (
  enrollment_id          INTEGER PRIMARY KEY REFERENCES enrollments(id),
  -- Identifies one installation. It can earn credits only once.
  source_event_id        TEXT NOT NULL UNIQUE,
  application_approved   INTEGER NOT NULL DEFAULT 0 CHECK (application_approved IN (0, 1)),
  installation_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (installation_confirmed IN (0, 1)),
  updated_at             TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS reward_offers (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  partner_name TEXT NOT NULL,
  description  TEXT NOT NULL,
  cost_gc      INTEGER NOT NULL CHECK (typeof(cost_gc) = 'integer' AND cost_gc > 0),
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS redemptions (
  id          INTEGER PRIMARY KEY,
  resident_id TEXT NOT NULL REFERENCES residents(id),
  offer_id    TEXT NOT NULL REFERENCES reward_offers(id),
  -- The cost charged at the time of redemption.
  cost_gc     INTEGER NOT NULL CHECK (typeof(cost_gc) = 'integer' AND cost_gc > 0),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- The ledger is the single source of truth for balances and program totals.
-- ISSUE rows are positive and belong to one installation. REDEEM rows are negative and belong to one redemption.
CREATE TABLE IF NOT EXISTS ledger_transactions (
  id              INTEGER PRIMARY KEY,
  resident_id     TEXT NOT NULL REFERENCES residents(id),
  kind            TEXT NOT NULL CHECK (kind IN ('ISSUE', 'REDEEM')),
  signed_amount   INTEGER NOT NULL CHECK (typeof(signed_amount) = 'integer' AND signed_amount <> 0),
  source_event_id TEXT UNIQUE REFERENCES verification_records(source_event_id),
  redemption_id   INTEGER UNIQUE REFERENCES redemptions(id),
  description     TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    (kind = 'ISSUE'  AND signed_amount > 0 AND source_event_id IS NOT NULL AND redemption_id IS NULL) OR
    (kind = 'REDEEM' AND signed_amount < 0 AND source_event_id IS NULL     AND redemption_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_ledger_resident ON ledger_transactions(resident_id, id);
