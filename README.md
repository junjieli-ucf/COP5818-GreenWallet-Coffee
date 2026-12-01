# GreenWallet Orlando

COP 5818 Final Project · GreenWallet Orlando Team: Dasha Krainova, Junjie Li, Hieu Nguyen, Sebastian Esteban

GreenWallet records fictional Green Credits (GC) for a fictional City of Orlando Energy Savings Program. A resident enrolls, a coordinator completes two verification checks and issues 500 GC once, and the resident redeems credits for a reward. Wallet balances and program totals are calculated from a SQLite ledger.

The stack is plain HTML, CSS, and JavaScript in the browser, Node.js with Express for the API, and a file-backed SQLite database.

All residents, addresses, partners, and credits are fictional. Green Credits have no cash value. The application has no login, no payments, and no connection to any City of Orlando or OUC system.

## Prerequisites

- Node.js 22 or newer, with npm. The project was tested with Node.js 24.23.0 and npm 11.21.3 on macOS.
- No other software, account, API key, or network service is needed.

## Install

```bash
npm ci
```

`npm ci` installs the exact versions in `package-lock.json`. Newer versions of npm may print an `install-scripts` warning for better-sqlite3. It can be ignored, because the package includes prebuilt binaries for common systems.

## Database initialization

No separate step is needed. The first `npm start` creates `data/greenwallet.db` from `db/schema.sql` and fills it with the fictional sample data in `db/seed.sql`. Later starts open the existing file and keep every saved change.

To return to the clean sample data at any time, run:

```bash
npm run db:reset
```

This removes all saved changes. It works whether the server is stopped or running.

## Start

```bash
npm start
```

Open <http://localhost:3000>. Stop the server with `Ctrl+C`.

The port and database path can be changed by copying `.env.example` to `.env`. The file is optional and holds no secrets.

## Fictional sample data

`db/seed.sql` contains everything below. The program issues 500 GC for one verified installation.

| Resident | Enrollment | Application approved | Installation confirmed | Wallet |
|---|---|---|---|---|
| Demo Resident 01 | Smart thermostat, ZIP 32801 | Yes | No | 0 GC |
| Demo Resident 02 | Attic insulation, ZIP 32803 | Yes | Yes | 200 GC (500 issued, 300 redeemed for a Free coffee) |
| Demo Resident 03 | Heat pump water heater, ZIP 32806 | No | No | 0 GC |
| Demo Resident 04 | Not enrolled | – | – | 0 GC |

| Reward | Cost |
|---|---|
| Reusable cup | 200 GC |
| Free coffee | 300 GC |
| Bike care workshop pass | 650 GC |

Starting program snapshot: 3 participants, 1 verified event, 500 GC issued, 300 GC redeemed, 200 GC outstanding.

## Tests

### Automated tests

```bash
npm test
```

This runs 23 tests with Node's built-in test runner. They start the Express app on a free port with a fresh sample database, send real HTTP requests, and check the responses and the stored rows. They cover the main workflow, the financial totals, validation, the ZIP and balance limits, missing records, persistence across a restart, and the database's own constraints. The server does not need to be running.

### Manual test plan

Run `npm run db:reset`, then `npm start`, and follow the steps in order. Each test depends on the ones before it. The expected results were calculated by hand from the sample data before the tests were run.

| Test | Steps | Expected result |
|---|---|---|
| T1 Main workflow | Open **Program Admin**. For Demo Resident 01, turn on **Installation confirmed**, then click **Issue +500 GC**. Click **View wallet** for Demo Resident 01, then click **Redeem** on Free coffee. | After issuing, the wallet shows 500 GC. After redeeming, it shows 500 − 300 = **200 GC**. Credit history has two entries: +500 GC (balance after 500 GC) and −300 GC (balance after 200 GC). All four progress steps are complete. |
| T2 Program snapshot | Open **Program Admin**. Then, in a second terminal, replay the issue with `curl -i -X POST http://localhost:3000/api/admin/enrollments/1/issue` and reload the page. | Issued = 500 + 500 = **1,000 GC**. Redeemed = 300 + 300 = **600 GC**. Outstanding = 1,000 − 600 = **400 GC**. Participants 3, verified events 2. The replay returns HTTP 200 with `"issued_now":false`, and the totals and the four ledger entries are unchanged. |
| T3 Issue rule | In **Program Admin**, turn on **Application approved** for Demo Resident 03 and leave **Installation confirmed** off. Click **Issue +500 GC** for Demo Resident 03. | Rejected with "Approval and installation confirmation are both required" (HTTP 409). Credits issued stays at 1,000 GC, and the ledger still has four entries. |
| T4 Required field and invalid value | Open the wallet of Demo Resident 04. (a) Leave **Upgrade type** empty, enter ZIP `32801`, and submit. (b) Choose Duct sealing, enter ZIP `3280`, and submit. (c) Change the ZIP to `32900` and submit. (d) Change the ZIP to `32899` and submit. | (a) Rejected: "Choose an upgrade type". (b) Rejected: "Service ZIP code must be exactly 5 digits". (c) Rejected: "Service ZIP code must be in the program area, 32801 to 32899". Each time, the inputs are kept and nothing is saved (HTTP 400). (d) Accepted, because 32899 is the upper limit: "Application submitted", the Enroll step is complete, and Program Admin shows 4 participants. |
| T5 Insufficient balance | Open the wallet of Demo Resident 02 (200 GC). Click **Redeem** on Free coffee (300 GC). | Rejected with a message that starts "Insufficient demo credits" (HTTP 409). The balance stays at 200 GC, and the history still has two entries. |
| T6 Boundary: balance equals cost | In the same wallet (200 GC), click **Redeem** on Reusable cup (200 GC). | Accepted, because the rule is balance ≥ cost and 200 ≥ 200. The balance becomes 200 − 200 = **0 GC**, with three history entries. Program Admin shows redeemed = 600 + 200 = **800 GC** and outstanding = 1,000 − 800 = **200 GC**. |
| T7 Empty result and missing record | (a) Open the wallet of Demo Resident 04 and look at Credit history. (b) Open <http://localhost:3000/#/wallet/demo-999>. (c) Run `curl -i http://localhost:3000/api/residents/demo-999/dashboard`. | (a) "No credit activity yet", and the balance is 0 GC. (b) The page shows "Record not found". (c) HTTP 404 with `{"error":"Resident not found"}`. |
| T8 Persistence | Stop the server with `Ctrl+C`. Run `npm start` again and reload the browser. | The same records are shown: Demo Resident 01 has 200 GC with two entries, Demo Resident 02 has 0 GC with three entries, and Demo Resident 04 is enrolled (Duct sealing, ZIP 32899). The snapshot shows 4 participants, 2 verified events, 1,000 GC issued, 800 GC redeemed, and 200 GC outstanding. |

Independent check of the final result: the four wallet balances add up to 200 + 0 + 0 + 0 = 200 GC, which equals the outstanding total.

## How the parts work together

1. The browser loads `public/index.html`, `styles.css`, and `app.js` from Express.
2. `public/app.js` calls the API with `fetch`, sends request bodies as JSON, and redraws the page from the JSON it receives. It does not calculate or store balances.
3. `app.js` (Express) validates each request with `validation.js`, then runs prepared SQL statements through better-sqlite3. Each issue and each redemption runs in one database transaction.
4. SQLite stores the records in `data/greenwallet.db`. The schema's keys, UNIQUE constraints, and CHECK constraints apply the same rules a second time.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Confirms that the server is running |
| GET | `/api/residents` | Lists the fictional residents and the upgrade types |
| GET | `/api/residents/:resident_id/dashboard` | Enrollment, wallet totals, ledger history, and reward offers for one resident |
| POST | `/api/residents/:resident_id/enrollment` | Submits an enrollment. Body: `upgrade_type`, `service_zip` |
| PATCH | `/api/admin/enrollments/:enrollment_id/mock-record` | Sets `application_approved`, `installation_confirmed`, or both |
| POST | `/api/admin/enrollments/:enrollment_id/issue` | Issues 500 GC after both checks. A replay adds nothing |
| POST | `/api/residents/:resident_id/redemptions` | Redeems a reward. Body: `offer_id` |
| GET | `/api/admin/overview` | Program snapshot and the enrollment list |
| GET | `/api/admin/ledger` | Every ledger entry |
| GET | `/api/admin/ledger.csv` | The ledger as a CSV download |

Status codes: 200 for reads, updates, and a replayed issue; 201 when a record is created; 400 for invalid input; 404 for a missing record or route; 409 when a business rule blocks the action. Errors are JSON of the form `{"error": "message"}`, with a `field` name when one input failed validation.

## Database

| Table | Key | Purpose and rules |
|---|---|---|
| `programs` | `id` | The program and its `issue_credits` (500) |
| `residents` | `id` | Fictional residents |
| `enrollments` | `id` | One per resident and program (UNIQUE). Foreign keys to `residents` and `programs`. CHECKs on the upgrade type and ZIP range |
| `verification_records` | `enrollment_id` | The two checks and a UNIQUE `source_event_id` for the installation. Foreign key to `enrollments` |
| `reward_offers` | `id` | Rewards with a positive whole-number cost |
| `redemptions` | `id` | One row per redeemed reward. Foreign keys to `residents` and `reward_offers` |
| `ledger_transactions` | `id` | Signed whole-number entries: ISSUE is positive and REDEEM is negative. UNIQUE `source_event_id` allows one ISSUE per installation. UNIQUE `redemption_id` allows one REDEEM per redemption |

## Money handling

Green Credits are the only unit. Every amount is stored and calculated as a whole-number INTEGER, so there are no fractions and no rounding. Nothing is converted to dollars.

- Wallet balance = sum of the resident's signed ledger entries = issued − redeemed.
- Program outstanding = total issued − total redeemed, from the same ledger.
- A redemption is accepted only when balance ≥ cost. The check and both inserts share one transaction.

## Project structure

```
server.js            Starts the server and opens the database
app.js               Express routes and SQL
validation.js        Server-side input validation
db.js                Opens, creates, and resets the database
db/schema.sql        Tables, keys, and constraints
db/seed.sql          Fictional sample data
scripts/reset-db.js  npm run db:reset
public/              index.html, styles.css, app.js (browser)
test/                Automated tests
data/                The SQLite file (created at first start, not in Git)
```

## Known limitations

- There is no login. The "Viewing as" list and the Program Admin view are open to anyone who can reach the server, so the application is for local demonstration only.
- Residents, reward offers, and the 500 GC rule come from the sample data. They cannot be edited in the interface.
- An enrollment cannot be edited or withdrawn after it is submitted, and a redemption cannot be reversed.
- The checks for an enrollment cannot be changed after its credits are issued.
- The interface is in English only, and dates are shown in the browser's time zone.
- If the connection drops after the server saves a change, the browser cannot know the outcome. Reload the page before retrying.

## Sources

- Express 5 documentation, <https://expressjs.com>
- better-sqlite3 API documentation, <https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md>
- SQLite documentation on transactions, UNIQUE constraints, CHECK constraints, and window functions, <https://sqlite.org/docs.html>
- COP 5818 class examples and assignment starters
- The page layout and colors follow the team's earlier GreenWallet prototype site.
