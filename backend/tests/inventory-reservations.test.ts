import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createPool } from "../src/db/pool.js";
import { consumeOrder, releaseOrder, reserveOrder } from "../src/services/inventoryReservations.js";
import { recordPaidOrder } from "../src/services/accounting.js";

const pool = createPool();
const suffix = randomUUID().replace(/-/g, "").slice(0, 20);
const productId = `test_res_${suffix}`;
const ingredientId = `test_ing_${suffix}`;
const orderId = `HP-RES-${suffix}`;

after(async () => {
  await pool.query("DELETE FROM accounting_entries WHERE ref_type = 'order' AND ref_id = $1", [orderId]);
  await pool.query("DELETE FROM orders WHERE id = $1", [orderId]);
  await pool.query("DELETE FROM stock_mutations WHERE ingredient_id = $1", [ingredientId]);
  await pool.query("DELETE FROM recipe_items WHERE product_id = $1", [productId]);
  await pool.query("DELETE FROM products WHERE id = $1", [productId]);
  await pool.query("DELETE FROM ingredients WHERE id = $1", [ingredientId]);
  await pool.end();
});

describe("inventory reservations", () => {
  it("reserve, consume, then rollback consumed stock on cancellation", async () => {
    const category = (await pool.query<{ id: string }>("SELECT id FROM categories LIMIT 1")).rows[0];
    assert.ok(category !== undefined);
    await pool.query("INSERT INTO products (id, name, category_id, price) VALUES ($1, $2, $3, 1000)", [productId, "Reservation test", category.id]);
    await pool.query("INSERT INTO ingredients (id, name, unit, stock_qty, cost_per_unit) VALUES ($1, $2, 'pcs', 10, 7.5)", [ingredientId, "Reservation test ingredient"]);
    await pool.query("INSERT INTO recipe_items (product_id, ingredient_id, quantity_required) VALUES ($1, $2, 2)", [productId, ingredientId]);
    await pool.query(
      "INSERT INTO orders (id, mode, total_amount, status, delivery_method, session_id, unique_code) VALUES ($1, 'instant', 1000, 'pending_payment', 'pickup', $2, $3)",
      [orderId, `session-${suffix}`, `ORD-RES-${suffix}`],
    );
    await pool.query("INSERT INTO order_items (order_id, product_id, quantity, price_at_order) VALUES ($1, $2, 1, 1000)", [orderId, productId]);

    const reserveClient = await pool.connect();
    try {
      await reserveClient.query("BEGIN");
      await reserveOrder(reserveClient, orderId, "test");
      await reserveClient.query("COMMIT");
    } finally { reserveClient.release(); }
    let stock = (await pool.query<{ stock_qty: string; reserved_qty: string }>("SELECT stock_qty, reserved_qty FROM ingredients WHERE id = $1", [ingredientId])).rows[0];
    assert.deepEqual(stock, { stock_qty: "10.00", reserved_qty: "2.00" });

    const consumeClient = await pool.connect();
    try {
      await consumeClient.query("BEGIN");
      await consumeOrder(consumeClient, orderId, "test");
      await consumeOrder(consumeClient, orderId, "test");
      await recordPaidOrder(consumeClient, orderId);
      await recordPaidOrder(consumeClient, orderId);
      await consumeClient.query("COMMIT");
    } finally { consumeClient.release(); }
    stock = (await pool.query<{ stock_qty: string; reserved_qty: string }>("SELECT stock_qty, reserved_qty FROM ingredients WHERE id = $1", [ingredientId])).rows[0];
    assert.deepEqual(stock, { stock_qty: "8.00", reserved_qty: "0.00" });

    const releaseClient = await pool.connect();
    try {
      await releaseClient.query("BEGIN");
      await releaseOrder(releaseClient, orderId, "rollback_cancel", "test");
      await releaseOrder(releaseClient, orderId, "rollback_cancel", "test");
      await releaseClient.query("COMMIT");
    } finally { releaseClient.release(); }
    stock = (await pool.query<{ stock_qty: string; reserved_qty: string }>("SELECT stock_qty, reserved_qty FROM ingredients WHERE id = $1", [ingredientId])).rows[0];
    assert.deepEqual(stock, { stock_qty: "10.00", reserved_qty: "0.00" });
    const reservation = await pool.query<{ state: string }>("SELECT state FROM order_ingredient_reservations WHERE order_id = $1", [orderId]);
    assert.equal(reservation.rows[0]?.state, "released");
    const snapshot = await pool.query<{ unit_cost: string; cogs_amount: string }>("SELECT unit_cost, cogs_amount FROM order_ingredient_reservations WHERE order_id = $1", [orderId]);
    assert.deepEqual(snapshot.rows[0], { unit_cost: "7.50", cogs_amount: "15.00" });
    const ledger = await pool.query<{ type: string; amount: string }>("SELECT type, amount FROM accounting_entries WHERE ref_type = 'order' AND ref_id = $1 ORDER BY type", [orderId]);
    assert.deepEqual(ledger.rows, [{ type: "cogs", amount: "15.00" }, { type: "revenue", amount: "1000.00" }]);
    const mutations = await pool.query<{ type: string; qty_delta: string }>("SELECT type, qty_delta FROM stock_mutations WHERE ref_code = $1 ORDER BY id", [orderId]);
    assert.deepEqual(mutations.rows, [
      { type: "reserve_order", qty_delta: "0.00" },
      { type: "out_order", qty_delta: "-2.00" },
      { type: "rollback_cancel", qty_delta: "2.00" },
    ]);
  });
});
