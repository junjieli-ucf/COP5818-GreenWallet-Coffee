const { createDatabase, clearDatabase, seedDemoData } = require('../db');
const db = createDatabase();
if (process.argv.includes('--reset')) clearDatabase(db);
const created = seedDemoData(db);
console.log(created || process.argv.includes('--reset') ? 'Synthetic coffee demo data ready.' : 'Demo data already exists; run npm run seed:reset to reset it.');
db.close();
