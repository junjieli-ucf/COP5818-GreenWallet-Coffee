// Returns the database to the clean fictional sample data. Run with: npm run db:reset
const path = require('node:path');
try {
  process.loadEnvFile(path.join(__dirname, '..', '.env'));
} catch { /* No .env file: the default database path is used. */ }

const { openDatabase, resetDatabase, defaultDatabasePath } = require('../db');

const db = openDatabase();
resetDatabase(db);
const totals = db.prepare(`SELECT
    (SELECT COUNT(*) FROM residents) AS residents,
    (SELECT COUNT(*) FROM enrollments) AS enrollments,
    (SELECT COALESCE(SUM(signed_amount), 0) FROM ledger_transactions WHERE kind = 'ISSUE') AS issued,
    (SELECT COALESCE(SUM(-signed_amount), 0) FROM ledger_transactions WHERE kind = 'REDEEM') AS redeemed
  `).get();
db.close();

console.log(`Sample data restored in ${defaultDatabasePath()}`);
console.log(`${totals.residents} residents, ${totals.enrollments} enrollments; ` +
  `${totals.issued} GC issued, ${totals.redeemed} GC redeemed, ${totals.issued - totals.redeemed} GC outstanding.`);
