import { randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { DeliveryMethod, Order, OrderMode, OrderStatus } from "../types.js";
import { consumeOrder, releaseOrder } from "./inventoryReservations.js";
import { recordPaidOrder } from "./accounting.js";

export function newCode(): string {
  // 128-bit crypto-random, hex uppercase (dipindah dari routes/qris.ts agar dipakai topup).
  return `ORD-${randomBytes(16).toString("hex").toUpperCase()}`;
}

function dayKey(now: Date): string {
  return `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
}

// Order-id harian via tabel order_seq: INSERT ... ON CONFLICT DO UPDATE bump atomik,
// aman lintas proses/replica (menggantikan counter in-memory).
export async function nextOrderId(pool: Pool, now: Date = new Date()): Promise<string> {
  const key = dayKey(now);
  const dayDate = `20${key.slice(0, 2)}-${key.slice(2, 4)}-${key.slice(4, 6)}`;
  const { rows } = await pool.query<{ n: number }>(
    "INSERT INTO order_seq (day, n) VALUES ($1, 1) ON CONFLICT (day) DO UPDATE SET n = order_seq.n + 1 RETURNING n",
    [dayDate],
  );
  const n = rows[0]?.n ?? 1;
  return `HP-${key}-${String(n).padStart(4, "0")}`;
}

// Validasi murni (tanpa I/O) — tetap sinkron.
export function deliveryError(method: DeliveryMethod, address: string | null | undefined): string | null {
  if (method === "delivery") {
    return address == null || address.length > 500 || address.trim().length < 10
      ? "Alamat pengiriman minimal 10 karakter, maksimal 500"
      : null;
  }
  return address != null ? "Alamat harus null untuk ambil sendiri" : null;
}

// createOrder (legacy, tanpa Turnstile/throttle) DIHAPUS bersama POST /orders.
// Satu-satunya jalur create: generate-code (checkout + Turnstile).

type OrderRow = {
  id: string; unique_code: string; mode: OrderMode; scheduled_at: Date | null;
  total_amount: number; paid_amount: number | null; status: OrderStatus;
  delivery_method: DeliveryMethod; delivery_address: string | null; delivery_fee: number | null;
  parent_code: string | null; donation_consent: boolean;
  paid_at: Date | null; queue_date: string | null; queue_no: number | null;
  cancel_reason?: string | null; delivery_receipt_url?: string | null;
};
type ItemRow = { product_id: string; quantity: number; note: string | null };

export async function getOrder(pool: Pool, id: string): Promise<Order | null> {
  const { rows } = await pool.query<OrderRow>(
    "SELECT id, mode, scheduled_at, total_amount, paid_amount, status, delivery_method, delivery_address, delivery_fee, parent_code, donation_consent, paid_at, queue_date, queue_no, cancel_reason, delivery_receipt_url FROM orders WHERE id = $1",
    [id],
  );
  const o = rows[0];
  if (o === undefined) return null;
  const items = await pool.query<ItemRow>("SELECT product_id, quantity, note FROM order_items WHERE order_id = $1", [id]);
  return {
    order_id: o.id,
    items: items.rows.map((r) => ({ item_id: randomUUID(), product_id: r.product_id, quantity: r.quantity, note: r.note })),
    mode: o.mode,
    scheduled_at: o.scheduled_at === null ? null : o.scheduled_at.toISOString(),
    total_amount: o.total_amount,
    paid_amount: o.paid_amount,
    status: o.status,
    delivery_method: o.delivery_method,
    delivery_address: o.delivery_address,
    delivery_fee: o.delivery_fee,
    parent_code: o.parent_code,
    donation_consent: o.donation_consent,
    paid_at: o.paid_at === null ? null : o.paid_at.toISOString(),
    queue_date: o.queue_date,
    queue_no: o.queue_no,
    cancel_reason: o.cancel_reason ?? null,
    delivery_receipt_url: o.delivery_receipt_url ?? null,
  };
}

function wibDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

async function assignPaymentQueue(client: PoolClient, orderId: string, paidAt: Date): Promise<void> {
  const existing = (await client.query<{ queue_no: number | null }>("SELECT queue_no FROM orders WHERE id = $1 FOR UPDATE", [orderId])).rows[0];
  if (existing?.queue_no !== null && existing?.queue_no !== undefined) return;
  const queueDate = wibDate(paidAt);
  const seq = await client.query<{ n: number }>(
    "INSERT INTO payment_queue_seq (queue_date, n) VALUES ($1, 1) ON CONFLICT (queue_date) DO UPDATE SET n = payment_queue_seq.n + 1 RETURNING n",
    [queueDate],
  );
  const queueNo = seq.rows[0]?.n;
  if (queueNo === undefined) throw new Error("payment queue sequence gagal");
  await client.query("UPDATE orders SET paid_at = $2, queue_date = $3, queue_no = $4 WHERE id = $1", [orderId, paidAt, queueDate, queueNo]);
}

export async function markPaid(pool: Pool, code: string, paidAmount: number, actor = "system"): Promise<Order | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (await client.query<{ id: string; total_amount: number; status: string }>("SELECT id, total_amount, status FROM orders WHERE unique_code = $1 FOR UPDATE", [code])).rows[0];
    if (row === undefined || row.status !== "pending_payment") { await client.query("ROLLBACK"); return null; }
    const next = paidAmount >= row.total_amount ? "paid" : "underpaid";
    await client.query("UPDATE orders SET status = $2, paid_amount = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1", [row.id, next, paidAmount]);
    if (next === "paid") {
      await consumeOrder(client, row.id);
      await recordPaidOrder(client, row.id);
      await assignPaymentQueue(client, row.id, new Date());
    }
    await client.query(
      "INSERT INTO audit_logs (actor, action, order_id, detail) VALUES ($1, 'mark_paid', $2, $3)",
      [actor, row.id, JSON.stringify({ unique_code: code, paid_amount: paidAmount })],
    );
    await client.query("COMMIT");
    return getOrder(pool, row.id);
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
    throw e;
  } finally { client.release(); }
}

export type SettleResult = "paid" | "not_found" | "invalid" | "insufficient";
export async function settleParent(pool: Pool, code: string, actor = "system"): Promise<SettleResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const parent = (await client.query<{ id: string; total_amount: number; paid_amount: number | null; status: string }>("SELECT id, total_amount, paid_amount, status FROM orders WHERE unique_code = $1 FOR UPDATE", [code])).rows[0];
    if (parent === undefined) { await client.query("ROLLBACK"); return "not_found"; }
    if (parent.status !== "underpaid" || parent.paid_amount === null) { await client.query("ROLLBACK"); return "invalid"; }
    const remaining = parent.total_amount - parent.paid_amount;
    const children = await client.query<{ s: string }>("SELECT COALESCE(SUM(paid_amount), 0) AS s FROM orders WHERE parent_code = $1 AND status = 'paid'", [code]);
    if (Number(children.rows[0]?.s ?? 0) < remaining) { await client.query("ROLLBACK"); return "insufficient"; }
    await client.query("UPDATE orders SET status = 'paid', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [parent.id]);
    await consumeOrder(client, parent.id);
    await recordPaidOrder(client, parent.id);
    await assignPaymentQueue(client, parent.id, new Date());
    await client.query(
      "INSERT INTO audit_logs (actor, action, order_id, detail) VALUES ($1, 'settle_parent', $2, $3)",
      [actor, parent.id, JSON.stringify({ unique_code: code })],
    );
    await client.query("COMMIT");
    return "paid";
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
    throw e;
  } finally { client.release(); }
}

// Histori milik sesi (tanpa PII alamat; item ringkas nama+qty untuk kartu histori).
export type MineItem = { product_id: string; name: string; name_en: string | null; quantity: number };
export async function listMine(pool: Pool, cartId: string, status?: string): Promise<Array<Omit<Order, "items"> & { id: string; unique_code: string; items: MineItem[] }>> {
  const cols = "id, unique_code, mode, scheduled_at, total_amount, paid_amount, status, delivery_method, delivery_fee, parent_code, donation_consent, created_at, delivery_address, paid_at, queue_date, queue_no, cancel_reason, delivery_receipt_url";
  const res = status === undefined
    ? await pool.query<OrderRow & { created_at: Date }>(`SELECT ${cols} FROM orders WHERE session_id = $1 ORDER BY created_at DESC LIMIT 100`, [cartId])
    : await pool.query<OrderRow & { created_at: Date }>(`SELECT ${cols} FROM orders WHERE session_id = $1 AND status = $2 ORDER BY created_at DESC LIMIT 100`, [cartId, status]);
  const ids = res.rows.map((o) => o.id);
  const itemRows = ids.length === 0 ? [] : (await pool.query<{ order_id: string; product_id: string; name: string; name_en: string | null; quantity: number }>(
    `SELECT oi.order_id, oi.product_id, p.name, p.name_en, oi.quantity FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ANY($1)`,
    [ids])).rows;
  const byOrder = new Map<string, MineItem[]>();
  for (const it of itemRows) {
    const list = byOrder.get(it.order_id) ?? [];
    list.push({ product_id: it.product_id, name: it.name, name_en: it.name_en, quantity: it.quantity });
    byOrder.set(it.order_id, list);
  }
  return res.rows.map((o) => ({
    order_id: o.id, id: o.id, unique_code: o.unique_code, items: byOrder.get(o.id) ?? [], mode: o.mode,
    scheduled_at: o.scheduled_at === null ? null : o.scheduled_at.toISOString(),
    total_amount: o.total_amount, paid_amount: o.paid_amount, status: o.status,
    delivery_method: o.delivery_method, delivery_fee: o.delivery_fee,
    delivery_address: o.delivery_address,
    paid_at: o.paid_at === null ? null : o.paid_at.toISOString(),
    queue_date: o.queue_date,
    queue_no: o.queue_no,
    cancel_reason: o.cancel_reason ?? null,
    delivery_receipt_url: o.delivery_receipt_url ?? null,
    parent_code: o.parent_code, donation_consent: o.donation_consent,
  }));
}

// Expire massal: pending_payment/underpaid yang updated_at-nya basi. Idempoten.
export async function expireStale(pool: Pool, olderThanHours: number): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const stale = await client.query<{ id: string }>(
      "SELECT id FROM orders WHERE status IN ('pending_payment','underpaid') AND updated_at < CURRENT_TIMESTAMP - ($1 || ' hours')::INTERVAL FOR UPDATE",
      [String(olderThanHours)],
    );
    for (const row of stale.rows) {
      await releaseOrder(client, row.id);
      await client.query("UPDATE orders SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE id = $1", [row.id]);
    }
    await client.query("COMMIT");
    return stale.rows.length;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
    throw e;
  } finally { client.release(); }
}

export async function setStatus(pool: Pool, id: string, status: OrderStatus): Promise<Order | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = (await client.query<{ status: string }>("SELECT status FROM orders WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (current === undefined || current.status !== "pending_payment") { await client.query("ROLLBACK"); return getOrder(pool, id); }
    await client.query("UPDATE orders SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1", [id, status]);
    if (status === "paid") {
      await consumeOrder(client, id);
      await recordPaidOrder(client, id);
      await assignPaymentQueue(client, id, new Date());
    } else if (status === "expired" || status === "failed") {
      await releaseOrder(client, id);
    }
    await client.query("COMMIT");
    return getOrder(pool, id);
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
    throw e;
  } finally { client.release(); }
}
