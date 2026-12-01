// Opens the file-backed SQLite database and creates it from db/schema.sql and db/seed.sql when needed.
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'db', 'schema.sql'), 'utf8');
const SEED_SQL = fs.readFileSync(path.join(__dirname, 'db', 'seed.sql'), 'utf8');
// Child tables come first so that foreign keys allow each DROP.
const TABLES_IN_DROP_ORDER = ['ledger_transactions', 'redemptions', 'verification_records',
  'enrollments', 'reward_offers', 'residents', 'programs'];

function defaultDatabasePath() {
  return path.resolve(__dirname, process.env.DATABASE_PATH || path.join('data', 'greenwallet.db'));
}

// Opens the database. A new or empty database receives the schema and the fictional sample data.
function openDatabase(filePath = defaultDatabasePath()) {
  if (filePath !== ':memory:') fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  db.pragma('foreign_keys = ON'); // SQLite does not enforce foreign keys unless asked.
  db.exec(SCHEMA_SQL);
  const hasData = db.prepare('SELECT 1 FROM programs LIMIT 1').get();
  if (!hasData) db.transaction(() => db.exec(SEED_SQL))();
  return db;
}

// Returns the database to the clean sample data. All saved changes are removed.
function resetDatabase(db) {
  db.transaction(() => {
    for (const table of TABLES_IN_DROP_ORDER) db.exec(`DROP TABLE IF EXISTS ${table}`);
    db.exec(SCHEMA_SQL);
    db.exec(SEED_SQL);
  })();
}

module.exports = { openDatabase, resetDatabase, defaultDatabasePath };
