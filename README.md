# GreenWallet Orlando — COP5818 course-stack demo

A local full-stack prototype using the COP5818 stack: plain HTML, CSS, and JavaScript; Node.js with Express; and SQLite. All residents, enrollment records, credits, rewards, and transactions are synthetic. Green Credits have no cash value. There is no City of Orlando or OUC API connection, payment processing, or production login.

## Run locally

Use Node.js 20 or later.

```bash
npm install
npm run seed:reset
npm start
```

Open <http://127.0.0.1:3000>. Stop the server with `Ctrl+C`. `npm run seed:reset` recreates the synthetic database in `data/greenwallet.db`. Normal server starts preserve changes. `npm run dev` starts Node's watch mode. Run the automated API tests with `npm test`.

## Demo flow

1. Open **Resident wallet**. The default Resident 01 is approved but has no installation confirmation or credits.
2. Open **Coordinator desk**. Confirm Resident 01's installation; the seeded application approval is already complete.
3. Click **Issue +500**. The resident now has 500 GC and the program snapshot updates.
4. Return to the wallet and redeem **Free coffee** for 300 GC. The wallet balance becomes 200 GC.
5. The initial seed already contains Resident 02's issue of 500 GC and coffee redemption of 300 GC. Therefore the starting snapshot is 500 issued / 300 redeemed / 200 outstanding; after the Resident 01 flow it is 1,000 / 600 / 400.
6. Try redeeming the 650 GC bike workshop with a 200 GC balance. The API rejects it and leaves the ledger unchanged.

The Coordinator desk edits mock records, issues credits only when both checks are complete, and prevents a second issue for the same installation. The Resident wallet shows balance, reward offers, and ledger history.

## API routes

- `GET /api/health`
- `GET /api/residents`
- `GET /api/residents/:resident_id/dashboard`
- `POST /api/residents/:resident_id/enrollment`
- `PATCH /api/admin/enrollments/:enrollment_id/mock-record`
- `POST /api/admin/enrollments/:enrollment_id/issue`
- `POST /api/residents/:resident_id/redemptions` with `{ "offer_id": "coffee-300" }`
- `GET /api/admin/overview`

Successful actions return HTTP 200. Business-rule conflicts such as an incomplete verification or insufficient balance return 409; unknown records return 404. Every API response identifies the dataset as synthetic.

## Design and integrity

SQLite stores residents, programs, enrollments, verification records, reward offers, redemptions, and ledger transactions. Wallet balances are calculated from the sum of signed ledger entries; the program snapshot is calculated from the same ledger. Database constraints enforce one enrollment per resident/program, unique installation events, and one ledger redemption per redemption. Issue and redemption writes use SQLite transactions.

## Tests

`npm test` checks seeded KPI calculations, the two-check issue gate, idempotent issuance, successful coffee redemption, insufficient-balance rejection without ledger changes, enrollment reuse, SQLite persistence, and invalid requests.

## Course proposal

The 2–3 page COP5818 P1 proposal is `COP5818_P1_GreenWallet_Coffee.docx`. It includes the actual route paths and expected outputs for this demo. Add the team's final name and complete member details before submitting; invite the instructor if the GitHub repository is private.
