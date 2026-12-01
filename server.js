// Starts the GreenWallet server. Run with: npm start
const path = require('node:path');
try {
  process.loadEnvFile(path.join(__dirname, '.env')); // Optional settings; see .env.example.
} catch { /* No .env file: the defaults below are used. */ }

const { openDatabase, defaultDatabasePath } = require('./db');
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 3000;
const db = openDatabase();
const server = createApp(db).listen(port, (err) => {
  if (err) {
    console.error(`Could not start on port ${port} (${err.code || err.message}). Is another copy running?`);
    process.exit(1);
  }
  console.log(`GreenWallet is running at http://localhost:${port}`);
  console.log(`Database file: ${defaultDatabasePath()}`);
  console.log('Press Ctrl+C to stop. Saved records stay in the database file.');
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeAllConnections();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
