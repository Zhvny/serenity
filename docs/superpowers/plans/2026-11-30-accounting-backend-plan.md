# Stage 3 Backend Accounting Implementation Plan

Spec: `docs/superpowers/specs/2026-11-30-accounting-backend-design.md`
Scope: backend only; local DB/tests only; no Azure or production data.

## 1. Migration and schema test

Files:

- Add `backend/migrations/033_accounting_snapshot.sql`.
- Add `backend/migrations/033_accounting_snapshot.down.sql`.

Changes:

1. Add `unit_cost` and `cogs_amount` to `order_ingredient_reservations` with non-negative defaults/checks.
2. Add `idx_accounting_entries_ref`.
3. Grant table/index sequence access to existing DB roles.
4. Keep migration reversible.

Check:

- Run migration against local DB.
- Verify existing schema rows remain readable.
- Run down/up only on a disposable migration test DB, never the working financial DB.

## 2. Snapshot reservation cost

Files:

- `backend/src/services/inventoryReservations.ts`
- `backend/tests/inventory-reservations.test.ts`

Changes:

1. Extend locked ingredient row with `cost_per_unit`.
2. Insert reservation `unit_cost` and `cogs_amount` using the locked cost.
3. Preserve current lock ordering, stock checks, and rollback behavior.
4. Keep consume/release mutation behavior unchanged except for reading the extended row shape.

Tests:

- Reservation stores exact cost and computed COGS.
- Changing ingredient cost after reservation leaves stored snapshot unchanged.

## 3. Accounting service

Files:

- Add `backend/src/services/accounting.ts`.
- Add `backend/tests/accounting.test.ts` if repository mocks are sufficient; otherwise cover through route/integration tests.

Changes:

1. Add `recordPaidOrder(client, orderId)`.
2. Insert revenue from `orders.total_amount`.
3. Sum consumed reservation `cogs_amount`; insert COGS only when a reservation exists.
4. Use `ON CONFLICT (type, ref_type, ref_id) DO NOTHING`.
5. Add expense ledger insertion helper.
6. Add void helper that locks the expense, updates void metadata, and rejects repeated voids.

Tests:

- First call inserts one revenue/COGS pair.
- Repeated call inserts no duplicate.
- Underpaid path creates neither entry.
- Legacy order without reservation does not get synthetic COGS.

## 4. Payment integration

Files:

- `backend/src/services/orders.ts`
- Existing reservation/order tests.

Changes:

1. Call `recordPaidOrder()` immediately after successful `consumeOrder()` in `markPaid()`.
2. Repeat in `settleParent()` and internal `setStatus()` paid path.
3. Keep all calls inside the existing transaction.
4. Ensure ledger failure rolls back status, queue, and inventory together.

Tests:

- Mark-paid with changed current ingredient cost uses reservation snapshot.
- Settlement records ledger once.
- Concurrent/retry payment does not duplicate entries.
- Overpayment records `total_amount`, not `paid_amount`.

## 5. Accounting repository

Files:

- Add `backend/src/repos/accounting.ts`.
- Add repository tests where practical.

Changes:

1. List expenses with bounded limit, month filter, optional void inclusion.
2. Create expense inside caller-provided transaction or expose a transaction callback that inserts expense, ledger, and audit atomically.
3. Void expense with row lock and typed result: not found, already void, success.
4. Query monthly summary using half-open date ranges.
5. Query daily summary rows for CSV.
6. Convert PostgreSQL numeric fields to numbers at the repository boundary.

## 6. Admin routes

Files:

- `backend/src/routes/admin.ts`
- Add `backend/tests/accounting-routes.test.ts`.

Changes:

1. Add strict Zod schemas for expense create, void, month, and include-voided query.
2. Add `GET /admin/expenses`.
3. Add `POST /admin/expenses`.
4. Add `POST /admin/expenses/:id/void`.
5. Add `GET /admin/accounting/summary`.
6. Add `GET /admin/accounting/export` with CSV content type/disposition and RFC 4180 escaping.
7. Reuse existing admin session, CSRF, origin, audit, and error patterns.

Tests:

- No session returns `401 UNAUTH`.
- Invalid amount/date/category/evidence URL returns `400 VALIDATION_ERROR`.
- Create returns `201` and persists expense, ledger, audit.
- Void returns `404`/`409` correctly and excludes expense from active summary.
- Invalid month returns `400 INVALID_MONTH`.
- Summary fields and BEP math match seeded local values.
- CSV header, escaping, response type, and disposition are correct.

## 7. Documentation

Files:

- `CHANGELOG.md`
- `TESTING.md`

Changes:

1. Add Stage 3 backend accounting entry under `[Unreleased]`.
2. Add accounting endpoint and invariant coverage to testing matrix.

## 8. Verification and commit boundaries

After each logical unit:

1. `npm run build` in `backend/`.
2. Targeted tests for the changed unit.
3. `git diff --check`.
4. Commit only the files in that unit.

Final gate:

```text
backend: npm run build
backend: npm test
frontend: npm test
frontend: npm run build
git diff --check
```

Inspect local DB after tests:

- no active temporary reservations;
- no test expenses/products/ingredients left;
- no production/Azure connection used.
