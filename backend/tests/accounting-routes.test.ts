import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import { createApp } from "../src/app.js";
import { createPool } from "../src/db/pool.js";
import { closeRedis } from "../src/db/redis.js";

const pool = createPool();
const password = "accounting-test-password";
const actor = "accounting-admin";

function headers(): Record<string, string> {
  return { "content-type": "application/json", origin: "http://localhost:5173", "x-csrf-token": "accounting-test-token", cookie: "csrf_token=accounting-test-token", "x-forwarded-for": `accounting-${randomUUID()}` };
}

describe("accounting admin routes", () => {
  let session = "";
  let expenseId = "";

  before(async () => {
    const salt = "accountingtestsalt";
    process.env.ADMIN_USER = actor;
    process.env.ADMIN_PASS_HASH = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
    const response = await createApp(pool).request("/api/v1/admin/login", { method: "POST", headers: headers(), body: JSON.stringify({ username: actor, password }) });
    assert.equal(response.status, 200);
    session = (response.headers.get("set-cookie") ?? "").match(/admin_session=([^;]+)/)?.[1] ?? "";
    assert.notEqual(session, "");
  });

  after(async () => {
    if (expenseId !== "") {
      await pool.query("DELETE FROM accounting_entries WHERE ref_type = 'expense' AND ref_id = $1", [expenseId]);
      await pool.query("DELETE FROM expenses WHERE id = $1", [expenseId]);
    }
    await pool.query("DELETE FROM audit_logs WHERE actor = $1", [actor]);
    await pool.query("DELETE FROM admin_sessions WHERE username = $1", [actor]);
    await pool.end();
    await closeRedis();
  });

  it("requires session and validates expense input", async () => {
    const app = createApp(pool);
    const unauth = await app.request("/api/v1/admin/expenses");
    assert.equal(unauth.status, 401);
    const invalid = await app.request("/api/v1/admin/expenses", { method: "POST", headers: { ...headers(), cookie: `admin_session=${session}; csrf_token=accounting-test-token` }, body: JSON.stringify({ expense_date: "2026-11-30", category: "other", amount: 10, vendor: "X", description: "X", evidence_url: "javascript:alert(1)" }) });
    assert.equal(invalid.status, 400);
    const protocolRelative = await app.request("/api/v1/admin/expenses", { method: "POST", headers: { ...headers(), cookie: `admin_session=${session}; csrf_token=accounting-test-token` }, body: JSON.stringify({ expense_date: "2026-11-30", category: "other", amount: 10, vendor: "X", description: "X", evidence_url: "//evil.test/receipt" }) });
    assert.equal(protocolRelative.status, 400);
  });

  it("creates, lists, summarizes, and voids an expense idempotently", async () => {
    const app = createApp(pool);
    const auth = { ...headers(), cookie: `admin_session=${session}; csrf_token=accounting-test-token` };
    const beforeSummary = await app.request("/api/v1/admin/accounting/summary?month=2026-11", { headers: { cookie: `admin_session=${session}` } });
    const beforeOpex = ((await beforeSummary.json()) as { data: { opex: number } }).data.opex;
    const created = await app.request("/api/v1/admin/expenses", { method: "POST", headers: auth, body: JSON.stringify({ expense_date: "2026-11-30", category: "operational", amount: 12345, vendor: "Vendor, Inc.", description: "Snack \"test\"", evidence_url: "/receipts/test" }) });
    assert.equal(created.status, 201);
    const createdBody = (await created.json()) as { data: { id: string; amount: number } };
    expenseId = createdBody.data.id;
    assert.equal(createdBody.data.amount, 12345);
    const ledger = await pool.query<{ type: string; amount: string }>("SELECT type, amount FROM accounting_entries WHERE ref_type = 'expense' AND ref_id = $1", [expenseId]);
    assert.deepEqual(ledger.rows, [{ type: "expense", amount: "12345.00" }]);

    const listed = await app.request("/api/v1/admin/expenses?month=2026-11", { headers: { cookie: `admin_session=${session}` } });
    assert.equal(listed.status, 200);
    assert.ok(((await listed.json()) as { data: Array<{ id: string }> }).data.some((row) => row.id === expenseId));
    const summary = await app.request("/api/v1/admin/accounting/summary?month=2026-11", { headers: { cookie: `admin_session=${session}` } });
    assert.equal(summary.status, 200);
    assert.equal(((await summary.json()) as { data: { opex: number } }).data.opex, beforeOpex + 12345);

    const voided = await app.request(`/api/v1/admin/expenses/${expenseId}/void`, { method: "POST", headers: auth, body: JSON.stringify({ reason: "Duplikat test" }) });
    assert.equal(voided.status, 200);
    const repeat = await app.request(`/api/v1/admin/expenses/${expenseId}/void`, { method: "POST", headers: auth, body: JSON.stringify({ reason: "Duplikat test" }) });
    assert.equal(repeat.status, 409);
    const afterVoid = await app.request("/api/v1/admin/accounting/summary?month=2026-11", { headers: { cookie: `admin_session=${session}` } });
    assert.equal(((await afterVoid.json()) as { data: { opex: number; expense_count: number } }).data.opex, beforeOpex);
  });

  it("rejects invalid month and exports escaped CSV", async () => {
    const app = createApp(pool);
    const auth = { cookie: `admin_session=${session}` };
    assert.equal((await app.request("/api/v1/admin/accounting/summary?month=2026-13", { headers: auth })).status, 400);
    const csv = await app.request("/api/v1/admin/accounting/export?month=2026-11", { headers: auth });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(csv.headers.get("content-disposition") ?? "", /serenity-accounting-2026-11\.csv/);
    assert.ok((await csv.text()).startsWith("date,revenue,cogs,gross_profit,opex,net_profit,paid_order_count,expense_count\r\n"));
  });
});
