import type { PoolClient } from "pg";

type ReservationRow = { ingredient_id: string; quantity: string | number; unit_cost?: string | number; cogs_amount?: string | number };
type IngredientRow = { id: string; stock_qty: string | number; reserved_qty: string | number; cost_per_unit: string | number };

export type ReservationFailure =
  | { ok: false; code: "RECIPE_NOT_FOUND"; product_id: string }
  | { ok: false; code: "INSUFFICIENT_STOCK"; ingredient_id: string };

export class ReservationError extends Error {
  constructor(readonly failure: ReservationFailure) {
    super(failure.code);
  }
}

async function mutation(
  client: PoolClient,
  ingredientId: string,
  type: "reserve_order" | "release_order" | "out_order" | "rollback_cancel",
  delta: number,
  refCode: string,
  notes: string,
  actor: string,
): Promise<void> {
  const row = (await client.query<{ stock_qty: string | number }>(
    "SELECT stock_qty FROM ingredients WHERE id = $1 FOR UPDATE", [ingredientId],
  )).rows[0];
  if (row === undefined) throw new Error("ingredient tidak ditemukan saat mutasi");
  await client.query(
    `INSERT INTO stock_mutations (ingredient_id, type, qty_delta, balance_after, ref_code, notes, actor)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [ingredientId, type, delta, row.stock_qty, refCode, notes, actor],
  );
}

async function orderIngredients(client: PoolClient, orderId: string): Promise<ReservationRow[]> {
  const { rows } = await client.query<ReservationRow>(
    `SELECT ri.ingredient_id, SUM(ri.quantity_required * oi.quantity) AS quantity
     FROM order_items oi JOIN recipe_items ri ON ri.product_id = oi.product_id
     WHERE oi.order_id = $1 GROUP BY ri.ingredient_id ORDER BY ri.ingredient_id`,
    [orderId],
  );
  return rows;
}

export async function reserveOrder(client: PoolClient, orderId: string, actor = "system"): Promise<void> {
  const products = await client.query<{ product_id: string }>(
    "SELECT DISTINCT product_id FROM order_items WHERE order_id = $1", [orderId],
  );
  for (const product of products.rows) {
    const recipe = await client.query("SELECT 1 FROM recipe_items WHERE product_id = $1 LIMIT 1", [product.product_id]);
    if (recipe.rowCount === 0) throw new ReservationError({ ok: false, code: "RECIPE_NOT_FOUND", product_id: product.product_id });
  }
  const needs = await orderIngredients(client, orderId);
  if (needs.length === 0) return;
  const ids = needs.map((row) => row.ingredient_id);
  const locked = await client.query<IngredientRow>(
    "SELECT id, stock_qty, reserved_qty, cost_per_unit FROM ingredients WHERE id = ANY($1::varchar[]) ORDER BY id FOR UPDATE", [ids],
  );
  const byId = new Map(locked.rows.map((row) => [row.id, row]));
  for (const need of needs) {
    const ingredient = byId.get(need.ingredient_id);
    if (ingredient === undefined || Number(ingredient.stock_qty) - Number(ingredient.reserved_qty) < Number(need.quantity)) {
      throw new ReservationError({ ok: false, code: "INSUFFICIENT_STOCK", ingredient_id: need.ingredient_id });
    }
  }
  for (const need of needs) {
    const ingredient = byId.get(need.ingredient_id);
    await client.query(
      `INSERT INTO order_ingredient_reservations (order_id, ingredient_id, quantity, unit_cost, cogs_amount, state, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'reserved', CURRENT_TIMESTAMP + INTERVAL '2 hours')`,
      [orderId, need.ingredient_id, need.quantity, Number(ingredient?.cost_per_unit ?? 0), Number(need.quantity) * Number(ingredient?.cost_per_unit ?? 0)],
    );
    await client.query("UPDATE ingredients SET reserved_qty = reserved_qty + $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1", [need.ingredient_id, need.quantity]);
    await mutation(client, need.ingredient_id, "reserve_order", 0, orderId, "reservasi order", actor);
  }
}

export async function consumeOrder(client: PoolClient, orderId: string, actor = "system"): Promise<void> {
  const reservations = await client.query<ReservationRow>(
    "SELECT ingredient_id, quantity FROM order_ingredient_reservations WHERE order_id = $1 AND state = 'reserved' ORDER BY ingredient_id", [orderId],
  );
  if (reservations.rows.length === 0) return;
  const ids = reservations.rows.map((row) => row.ingredient_id);
  await client.query("SELECT id FROM ingredients WHERE id = ANY($1::varchar[]) ORDER BY id FOR UPDATE", [ids]);
  for (const reservation of reservations.rows) {
    await client.query(
      `UPDATE ingredients SET stock_qty = stock_qty - $2, reserved_qty = reserved_qty - $2,
         updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND stock_qty >= $2 AND reserved_qty >= $2`,
      [reservation.ingredient_id, reservation.quantity],
    );
    await client.query("UPDATE order_ingredient_reservations SET state = 'consumed' WHERE order_id = $1 AND ingredient_id = $2 AND state = 'reserved'", [orderId, reservation.ingredient_id]);
    await mutation(client, reservation.ingredient_id, "out_order", -Number(reservation.quantity), orderId, "konsumsi order paid", actor);
  }
}

export async function releaseOrder(client: PoolClient, orderId: string, type: "release_order" | "rollback_cancel" = "release_order", actor = "system"): Promise<void> {
  const reservations = await client.query<ReservationRow>(
    `SELECT ingredient_id, quantity FROM order_ingredient_reservations
     WHERE order_id = $1 AND state ${type === "rollback_cancel" ? "IN ('reserved', 'consumed')" : "= 'reserved'"}
     ORDER BY ingredient_id`, [orderId],
  );
  if (reservations.rows.length === 0) return;
  const ids = reservations.rows.map((row) => row.ingredient_id);
  await client.query("SELECT id FROM ingredients WHERE id = ANY($1::varchar[]) ORDER BY id FOR UPDATE", [ids]);
  for (const reservation of reservations.rows) {
    const state = (await client.query<{ state: "reserved" | "consumed" }>(
      "SELECT state FROM order_ingredient_reservations WHERE order_id = $1 AND ingredient_id = $2 FOR UPDATE",
      [orderId, reservation.ingredient_id],
    )).rows[0]?.state;
    if (state === "reserved") {
      await client.query("UPDATE ingredients SET reserved_qty = reserved_qty - $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND reserved_qty >= $2", [reservation.ingredient_id, reservation.quantity]);
    } else if (state === "consumed" && type === "rollback_cancel") {
      await client.query("UPDATE ingredients SET stock_qty = stock_qty + $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1", [reservation.ingredient_id, reservation.quantity]);
    } else {
      continue;
    }
    await client.query("UPDATE order_ingredient_reservations SET state = 'released' WHERE order_id = $1 AND ingredient_id = $2 AND state = 'reserved'", [orderId, reservation.ingredient_id]);
    await client.query("UPDATE order_ingredient_reservations SET state = 'released' WHERE order_id = $1 AND ingredient_id = $2 AND state = 'consumed'", [orderId, reservation.ingredient_id]);
    await mutation(client, reservation.ingredient_id, type, state === "consumed" ? Number(reservation.quantity) : 0, orderId, "release/rollback reservasi order", actor);
  }
}
