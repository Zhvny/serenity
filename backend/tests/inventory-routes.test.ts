import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { scryptSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.js";
import { createPool } from "../src/db/pool.js";

const pool = createPool();
const password = "inventory-test-password";

function headers(): Record<string, string> {
  return {
    "content-type": "application/json",
    origin: "http://localhost:5173",
    "x-csrf-token": "inventory-test-token",
    cookie: "csrf_token=inventory-test-token",
    "x-debug-key": "inventory-debug",
    "x-forwarded-for": `inventory-test-${randomUUID()}`,
  };
}

describe("inventory admin routes", () => {
  let session = "";

  before(async () => {
    const salt = "inventorytestsalt";
    process.env.ADMIN_USER = "inventory-admin";
    process.env.INTERNAL_KEY = "inventory-debug";
    process.env.ADMIN_PASS_HASH = `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
    const response = await createApp(pool).request("/api/v1/admin/login", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ username: "inventory-admin", password }),
    });
    assert.equal(response.status, 200);
    session = (response.headers.get("set-cookie") ?? "").match(/admin_session=([^;]+)/)?.[1] ?? "";
    assert.notEqual(session, "");
  });

  after(async () => {
    await pool.query("DELETE FROM audit_logs WHERE actor = $1", ["inventory-admin"]);
    await pool.query("DELETE FROM admin_sessions WHERE username = $1", ["inventory-admin"]);
    await pool.end();
  });

  it("lists ingredients and rejects invalid stock adjustment", async () => {
    const app = createApp(pool);
    const list = await app.request("/api/v1/admin/ingredients", { headers: { cookie: `admin_session=${session}`, "x-debug-key": "inventory-debug" } });
    assert.equal(list.status, 200);
    const data = (await list.json()) as { data: Array<{ id: string; low_stock: boolean }> };
    assert.ok(data.data.some((item) => item.id === "ing_olive_oil"));
    assert.equal(typeof data.data[0]?.low_stock, "boolean");

    const invalid = await app.request("/api/v1/admin/ingredients/ing_olive_oil/adjust", {
      method: "POST",
      headers: { ...headers(), cookie: `admin_session=${session}; csrf_token=inventory-test-token` },
      body: JSON.stringify({ qty_add: 0, cost_per_unit: 1, notes: "invalid" }),
    });
    assert.equal(invalid.status, 400);
  });

  it("reads and replaces an existing recipe", async () => {
    const app = createApp(pool);
    const route = "/api/v1/admin/products/samp_001/recipe";
    const before = await app.request(route, { headers: { cookie: `admin_session=${session}`, "x-debug-key": "inventory-debug" } });
    assert.equal(before.status, 200);
    const original = (await before.json()) as { data: Array<{ ingredient_id: string; quantity_required: number }> };
    assert.ok(original.data.length > 0);

    const replaced = await app.request(route, {
      method: "PUT",
      headers: { ...headers(), cookie: `admin_session=${session}; csrf_token=inventory-test-token` },
      body: JSON.stringify({ items: original.data }),
    });
    assert.equal(replaced.status, 200);
    const result = (await replaced.json()) as { data: Array<{ ingredient_id: string }> };
    assert.equal(result.data.length, original.data.length);
  });
});
