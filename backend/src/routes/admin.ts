import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Pool } from "pg";
import { productRepo } from "../repos/products.js";
import { inventoryRepo } from "../repos/inventory.js";
import { createSession, destroySession, isLocked, recordLogin, sessionUser, verifyPassword } from "../services/adminAuth.js";
import { markPaid, settleParent } from "../services/orders.js";
import { releaseOrder } from "../services/inventoryReservations.js";
import { createExpense, dailySummary, listExpenses, summary, voidExpense } from "../repos/accounting.js";

const loginSchema = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(256) });
// URL gambar: absolut http(s) ATAU path relatif-root (/images/...). Menolak
// javascript:/data:/vbscript: (stored-XSS via <img>/preview) + batas 500.
const imageUrlField = z.string().max(500).refine((s) => /^(https?:\/\/|\/)/.test(s), { message: "URL gambar tidak valid" }).nullish();
const createSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  category_id: z.string().min(1).max(64),
  price: z.number().int().min(1).max(10_000_000),
  tags: z.array(z.string().min(1).max(64)).max(20).optional(),
  image_url: imageUrlField,
  description: z.string().max(2000).nullish(),
  name_en: z.string().max(200).nullish(),
  description_en: z.string().max(2000).nullish(),
});
const updateSchema = z.object({
  name: z.string().min(1).max(200),
  category_id: z.string().min(1).max(64),
  price: z.number().int().min(1).max(10_000_000),
  tags: z.array(z.string().min(1).max(64)).max(20).optional(),
  image_url: imageUrlField,
  description: z.string().max(2000).nullish(),
  name_en: z.string().max(200).nullish(),
  description_en: z.string().max(2000).nullish(),
});
const ingredientSchema = z.object({
  id: z.string().min(1).max(50),
  name: z.string().min(1).max(100),
  unit: z.enum(["gram", "ml", "pcs"]),
  min_threshold: z.number().finite().min(0).max(1_000_000_000),
  cost_per_unit: z.number().finite().min(0).max(1_000_000_000),
});
const ingredientUpdateSchema = ingredientSchema.omit({ id: true });
const stockAdjustSchema = z.object({
  qty_add: z.number().finite().min(-1_000_000_000).max(1_000_000_000).refine((value) => value !== 0, "qty_add tidak boleh nol"),
  cost_per_unit: z.number().finite().min(0).max(1_000_000_000),
  notes: z.string().min(1).max(500),
});
const recipeSchema = z.object({
  items: z.array(z.object({
    ingredient_id: z.string().min(1).max(50),
    quantity_required: z.number().finite().positive().max(1_000_000_000),
  })).max(100),
}).superRefine((body, ctx) => {
  const ids = new Set<string>();
  body.items.forEach((item, index) => {
    if (ids.has(item.ingredient_id)) {
      ctx.addIssue({ code: "custom", path: ["items", index, "ingredient_id"], message: "Bahan duplikat" });
    }
    ids.add(item.ingredient_id);
  });
});
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Bulan tidak valid");
const expenseDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  const now = new Date();
  const max = new Date(now);
  max.setUTCFullYear(max.getUTCFullYear() + 1);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && parsed <= max;
};
const expenseSchema = z.object({
  expense_date: z.string().refine(expenseDate, "Tanggal tidak valid"),
  category: z.enum(["raw_material", "packaging", "operational", "transport", "marketing", "other"]),
  amount: z.number().int().finite().positive().max(9_999_999_999),
  vendor: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(500),
  evidence_url: z.string().max(500).refine((value) => /^(https:\/\/|\/)/.test(value), "URL bukti tidak valid"),
});
const voidExpenseSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export function loginRoute(pool: Pool): Hono {
  const r = new Hono();
  r.post("/login", zValidator("json", loginSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const { username, password } = c.req.valid("json");
    // Anti-oracle (F6): terkunci maupun salah -> 401 INVALID_CREDS seragam.
    // Kunci tetap ditegakkan (password benar saat terkunci pun ditolak),
    // tapi penyerang tak bisa membedakan user-ada vs terkunci vs salah.
    const locked = await isLocked(pool, username);
    const valid = !locked && username === (process.env.ADMIN_USER ?? "") && (await verifyPassword(password));
    await recordLogin(pool, username, valid);
    if (!valid) {
      return c.json({ status: "error", code: "INVALID_CREDS", message: "Kredensial salah" }, 401);
    }
    const sessionId = await createSession(pool, username);
    c.header("Set-Cookie", `admin_session=${sessionId}; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=${12 * 3600}`);
    return c.json({ status: "success", data: null });
  });
  r.post("/logout", async (c) => {
    const id = c.req.header("cookie")?.match(/admin_session=([^;]+)/)?.[1];
    if (id !== undefined) await destroySession(pool, id);
    c.header("Set-Cookie", "admin_session=; HttpOnly; SameSite=None; Secure; Path=/; Max-Age=0");
    return c.json({ status: "success", data: null });
  });
  return r;
}

type AdminVars = { adminUser: string };

export function adminRoutes(pool: Pool): Hono<{ Variables: AdminVars }> {
  const r = new Hono<{ Variables: AdminVars }>();
  const repo = productRepo(pool);
  const inventory = inventoryRepo(pool);

  r.use("*", async (c, next) => {
    const user = await sessionUser(pool, c.req.header("cookie"));
    if (user === null) {
      return c.json({ status: "error", code: "UNAUTH", message: "Login dulu" }, 401);
    }
    c.set("adminUser", user);
    await next();
  });

  r.get("/products", async (c) => {
    return c.json({ status: "success", data: await repo.listAll() });
  });

  r.post("/products", zValidator("json", createSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const body = c.req.valid("json");
    const created = await repo.create({ id: body.id, name: body.name, category_id: body.category_id, price: body.price, tags: body.tags ?? [], image_url: body.image_url ?? null, description: body.description ?? null, name_en: body.name_en ?? null, description_en: body.description_en ?? null });
    // audit_logs.order_id khusus order; aksi produk catat id di detail JSON.
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "create_product", JSON.stringify({ id: created.id })]);
    return c.json({ status: "success", data: created });
  });

  r.post("/products/:id/deactivate", async (c) => {
    const id = c.req.param("id");
    const ok = await repo.deactivate(id);
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "deactivate_product", JSON.stringify({ id })]);
    return c.json({ status: "success", data: { deactivated: ok } });
  });

  r.post("/products/:id/reactivate", async (c) => {
    const id = c.req.param("id");
    const ok = await repo.reactivate(id);
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "reactivate_product", JSON.stringify({ id })]);
    return c.json({ status: "success", data: { reactivated: ok } });
  });

  r.put("/products/:id", zValidator("json", updateSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
    const ok = await repo.update(id, { name: body.name, category_id: body.category_id, price: body.price, tags: body.tags ?? [], image_url: body.image_url ?? null, description: body.description ?? null, name_en: body.name_en ?? null, description_en: body.description_en ?? null });
    if (!ok) return c.json({ status: "error", code: "PRODUCT_NOT_FOUND", message: "Produk tidak ditemukan" }, 404);
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "update_product", JSON.stringify({ id })]);
    return c.json({ status: "success", data: { id } });
  });

  r.get("/ingredients", async (c) => {
    return c.json({ status: "success", data: await inventory.listIngredients() });
  });

  r.post("/ingredients", zValidator("json", ingredientSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const body = c.req.valid("json");
    const created = await inventory.createIngredient(body);
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "create_ingredient", JSON.stringify({ id: created.id })]);
    return c.json({ status: "success", data: created }, 201);
  });

  r.put("/ingredients/:id", zValidator("json", ingredientUpdateSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const id = c.req.param("id");
    const updated = await inventory.updateIngredient(id, c.req.valid("json"));
    if (updated === null) return c.json({ status: "error", code: "INGREDIENT_NOT_FOUND", message: "Bahan tidak ditemukan" }, 404);
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "update_ingredient", JSON.stringify({ id })]);
    return c.json({ status: "success", data: updated });
  });

  r.post("/ingredients/:id/adjust", zValidator("json", stockAdjustSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const id = c.req.param("id");
    const updated = await inventory.adjustStock(id, c.req.valid("json"), c.get("adminUser"));
    if (updated.kind === "not_found") return c.json({ status: "error", code: "INGREDIENT_NOT_FOUND", message: "Bahan tidak ditemukan" }, 404);
    if (updated.kind === "insufficient_stock") return c.json({ status: "error", code: "INSUFFICIENT_STOCK", message: "Stok tidak boleh negatif" }, 409);
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "adjust_stock", JSON.stringify({ id, qty_add: c.req.valid("json").qty_add })]);
    return c.json({ status: "success", data: updated.data });
  });

  r.get("/products/:id/recipe", async (c) => {
    const id = c.req.param("id");
    const product = await pool.query("SELECT 1 FROM products WHERE id = $1", [id]);
    if ((product.rowCount ?? 0) === 0) return c.json({ status: "error", code: "PRODUCT_NOT_FOUND", message: "Produk tidak ditemukan" }, 404);
    return c.json({ status: "success", data: await inventory.getRecipe(id) });
  });

  r.put("/products/:id/recipe", zValidator("json", recipeSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
    const product = await pool.query("SELECT 1 FROM products WHERE id = $1", [id]);
    if ((product.rowCount ?? 0) === 0) return c.json({ status: "error", code: "PRODUCT_NOT_FOUND", message: "Produk tidak ditemukan" }, 404);
    const ingredientIds = body.items.map((item) => item.ingredient_id);
    const existing = ingredientIds.length === 0 ? 0 : (await pool.query<{ id: string }>("SELECT id FROM ingredients WHERE id = ANY($1::varchar[])", [ingredientIds])).rows.length;
    if (existing !== ingredientIds.length) return c.json({ status: "error", code: "INGREDIENT_NOT_FOUND", message: "Bahan tidak ditemukan" }, 404);
    const recipe = await inventory.replaceRecipe(id, body.items);
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "replace_recipe", JSON.stringify({ product_id: id, item_count: body.items.length })]);
    return c.json({ status: "success", data: recipe });
  });

  r.get("/expenses", async (c) => {
    const month = c.req.query("month");
    const includeVoidedRaw = c.req.query("include_voided");
    if (month !== undefined && !monthSchema.safeParse(month).success) return c.json({ status: "error", code: "INVALID_MONTH", message: "Bulan tidak valid" }, 400);
    if (includeVoidedRaw !== undefined && includeVoidedRaw !== "true" && includeVoidedRaw !== "false") return c.json({ status: "error", code: "VALIDATION_ERROR", message: "include_voided tidak valid" }, 400);
    return c.json({ status: "success", data: await listExpenses(pool, month, includeVoidedRaw === "true") });
  });

  r.post("/expenses", zValidator("json", expenseSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const body = c.req.valid("json");
    const created = await createExpense(pool, body, c.get("adminUser"));
    return c.json({ status: "success", data: created }, 201);
  });

  r.post("/expenses/:id/void", zValidator("json", voidExpenseSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Alasan tidak valid" }, 400);
  }), async (c) => {
    const result = await voidExpense(pool, c.req.param("id"), c.get("adminUser"), c.req.valid("json").reason);
    if (result === "not_found") return c.json({ status: "error", code: "EXPENSE_NOT_FOUND", message: "Pengeluaran tidak ditemukan" }, 404);
    if (result === "already_void") return c.json({ status: "error", code: "EXPENSE_ALREADY_VOID", message: "Pengeluaran sudah dibatalkan" }, 409);
    return c.json({ status: "success", data: { voided: true } });
  });

  r.get("/accounting/summary", async (c) => {
    const month = c.req.query("month");
    if (month === undefined || !monthSchema.safeParse(month).success) return c.json({ status: "error", code: "INVALID_MONTH", message: "Bulan wajib berformat YYYY-MM" }, 400);
    return c.json({ status: "success", data: await summary(pool, month) });
  });

  r.get("/accounting/export", async (c) => {
    const month = c.req.query("month");
    if (month === undefined || !monthSchema.safeParse(month).success) return c.json({ status: "error", code: "INVALID_MONTH", message: "Bulan wajib berformat YYYY-MM" }, 400);
    const rows = await dailySummary(pool, month);
    const header = "date,revenue,cogs,gross_profit,opex,net_profit,paid_order_count,expense_count";
    const quote = (value: string | number): string => { const text = String(value); return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
    const csv = [header, ...rows.map((row) => Object.values(row).map(quote).join(","))].join("\r\n") + "\r\n";
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename=serenity-accounting-${month}.csv`);
    return c.body(csv);
  });

  // Daftar order untuk konfirmasi (default: pending_payment). PII tulis-saja:
  // delivery_address/koordinat/nomor HP TIDAK dikembalikan di list; nama ikut agar bisa dicocokkan
  // dengan nama pengirim transfer.
  r.get("/orders", async (c) => {
    const status = c.req.query("status") ?? "pending_payment";
    const allowed = new Set(["pending_payment", "paid", "underpaid", "expired", "failed", "cancelled", "preparing", "ready", "done"]);
    if (!allowed.has(status)) {
      return c.json({ status: "error", code: "INVALID_STATUS", message: "Status tidak valid" }, 400);
    }
    const { rows } = await pool.query(
      `SELECT id, unique_code, total_amount, paid_amount, status, delivery_method, delivery_fee, created_at, customer_name, paid_at, queue_date, queue_no
       FROM orders WHERE status = $1 ORDER BY created_at DESC LIMIT 200`,
      [status],
    );
    return c.json({ status: "success", data: rows });
  });

  // Transisi pemenuhan maju-ketat: paid -> preparing -> ready -> done. Tolak lompat/mundur.
  const NEXT: Record<string, string> = { paid: "preparing", preparing: "ready", ready: "done" };
  r.post("/orders/:code/advance", async (c) => {
    const code = c.req.param("code");
    const cur = await pool.query<{ status: string }>("SELECT status FROM orders WHERE unique_code = $1", [code]);
    const status = cur.rows[0]?.status;
    if (status === undefined) {
      return c.json({ status: "error", code: "ORDER_NOT_FOUND", message: "Order tidak ditemukan" }, 404);
    }
    const next = NEXT[status];
    if (next === undefined) {
      return c.json({ status: "error", code: "INVALID_TRANSITION", message: "Status berubah, muat ulang" }, 409);
    }
    // Transisi atomik + aman balapan: hanya update bila status masih sama.
    const upd = await pool.query<{ status: string }>(
      "UPDATE orders SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE unique_code = $1 AND status = $3 RETURNING status",
      [code, next, status],
    );
    if (upd.rowCount === 0) {
      return c.json({ status: "error", code: "INVALID_TRANSITION", message: "Status berubah, muat ulang" }, 409);
    }
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "advance_order", JSON.stringify({ unique_code: code, from: status, to: next })]);
    return c.json({ status: "success", data: { status: next } });
  });

  // Pembatalan pesanan oleh admin: berlaku untuk semua status yang belum selesai.
  const CANCELLABLE = new Set(["pending_payment", "underpaid", "paid", "preparing", "ready"]);
  r.post("/orders/:code/cancel", async (c) => {
    const code = c.req.param("code");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: unknown };
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 200) : null;
    if (reason === null || reason.length < 3) {
      return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Alasan pembatalan wajib diisi (min 3 karakter)" }, 400);
    }
    const cancelClient = await pool.connect();
    try {
      await cancelClient.query("BEGIN");
      const current = (await cancelClient.query<{ id: string; status: string }>("SELECT id, status FROM orders WHERE unique_code = $1 FOR UPDATE", [code])).rows[0];
      if (current === undefined) {
        await cancelClient.query("ROLLBACK");
        return c.json({ status: "error", code: "ORDER_NOT_FOUND", message: "Order tidak ditemukan" }, 404);
      }
      if (!CANCELLABLE.has(current.status)) {
        await cancelClient.query("ROLLBACK");
        return c.json({ status: "error", code: "INVALID_TRANSITION", message: "Pesanan dengan status ini tidak dapat dibatalkan" }, 409);
      }
      await cancelClient.query(
        "UPDATE orders SET status = 'cancelled', cancel_reason = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1",
        [current.id, reason],
      );
      await releaseOrder(cancelClient, current.id, "rollback_cancel", c.get("adminUser"));
      await cancelClient.query(
        `INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`,
        [c.get("adminUser"), "cancel_order", JSON.stringify({ unique_code: code, from: current.status, to: "cancelled", reason })],
      );
      await cancelClient.query("COMMIT");
    } catch (error) {
      try { await cancelClient.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
      throw error;
    } finally { cancelClient.release(); }
    return c.json({ status: "success", data: { status: "cancelled" } });
  });

  // Detail satu order (untuk konfirmasi admin): item + alamat bila delivery (PII, hanya di detail).
  r.get("/orders/:code", async (c) => {
    const code = c.req.param("code");
    const o = await pool.query<{
      id: string; unique_code: string; total_amount: number; paid_amount: number | null; parent_code: string | null; status: string; mode: string; scheduled_at: Date | null; delivery_method: string; delivery_address: string | null; delivery_fee: number | null; delivery_lat: string | null; delivery_lng: string | null; created_at: Date; customer_name: string | null; customer_phone: string | null; cancel_reason: string | null; delivery_receipt_url: string | null; paid_at: Date | null; queue_date: string | null; queue_no: number | null;
    }>(
      `SELECT id, unique_code, total_amount, paid_amount, parent_code, status, mode, scheduled_at, delivery_method, delivery_address, delivery_fee, delivery_lat, delivery_lng, created_at, customer_name, customer_phone, cancel_reason, delivery_receipt_url, paid_at, queue_date, queue_no FROM orders WHERE unique_code = $1`,
      [code],
    );
    const order = o.rows[0];
    if (order === undefined) {
      return c.json({ status: "error", code: "ORDER_NOT_FOUND", message: "Order tidak ditemukan" }, 404);
    }
    const items = await pool.query<{ product_id: string; name: string; quantity: number; note: string | null; price_at_order: number }>(
      `SELECT oi.product_id, p.name, oi.quantity, oi.note, oi.price_at_order FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1`,
      [order.id],
    );
    // Info kelayakan Lunaskan: sisa vs total anak top-up yang sudah lunas.
    let settle_info: { sisa: number; anak_lunas: number; bisa: boolean } | null = null;
    if (order.status === "underpaid" && order.paid_amount !== null) {
      const sisa = order.total_amount - order.paid_amount;
      const sum = await pool.query<{ s: string }>(
        "SELECT COALESCE(SUM(paid_amount), 0) AS s FROM orders WHERE parent_code = $1 AND status = 'paid'", [code]);
      const anak = Number(sum.rows[0]?.s ?? 0);
      settle_info = { sisa, anak_lunas: anak, bisa: anak >= sisa };
    }
    return c.json({ status: "success", data: { ...order, items: items.rows, settle_info } });
  });

  // Mark-paid QRIS: catat nominal aktual; kurang -> underpaid, cukup/lebih -> paid.
  // Idempoten (hanya transisi dari pending_payment) + audit.
  const markPaidSchema = z.object({ paid_amount: z.number().int().min(1) });
  r.post("/orders/:code/mark-paid", zValidator("json", markPaidSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const code = c.req.param("code");
    const paidAmount = c.req.valid("json").paid_amount;
    const exists = await pool.query("SELECT 1 FROM orders WHERE unique_code = $1", [code]);
    if ((exists.rowCount ?? 0) === 0) {
      return c.json({ status: "error", code: "ORDER_NOT_FOUND", message: "Order tidak ditemukan" }, 404);
    }
    const order = await markPaid(pool, code, paidAmount);
    const changed = order !== null;
    // Audit hanya saat transisi nyata terjadi (double-click -> satu catat).
    if (changed) {
      await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "mark_paid", JSON.stringify({ unique_code: code, paid_amount: paidAmount })]);
    }
    return c.json({ status: "success", data: { paid: order?.status === "paid", changed, status: order?.status ?? null } });
  });

  // Ongkir tunai (opsi B): admin input manual setelah cek aplikasi kurir.
  // Hanya untuk delivery; nominal QRIS tak tersentuh (dibayar tunai).
  const feeSchema = z.object({
    delivery_fee: z.number().int().min(0).max(10_000_000),
    // Validasi scheme sama dengan imageUrlField: tolak javascript:/data:/vbscript: (stored XSS via href).
    delivery_receipt_url: imageUrlField,
  });
  r.post("/orders/:code/delivery-fee", zValidator("json", feeSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const code = c.req.param("code");
    const { delivery_fee: fee, delivery_receipt_url: receiptUrl } = c.req.valid("json");
    const cur = await pool.query<{ delivery_method: string; delivery_fee: number | null; delivery_receipt_url: string | null }>(
      "SELECT delivery_method, delivery_fee, delivery_receipt_url FROM orders WHERE unique_code = $1", [code]);
    const row = cur.rows[0];
    if (row === undefined) {
      return c.json({ status: "error", code: "ORDER_NOT_FOUND", message: "Order tidak ditemukan" }, 404);
    }
    if (row.delivery_method !== "delivery") {
      return c.json({ status: "error", code: "INVALID_FEE", message: "Ongkir hanya untuk order diantar" }, 409);
    }
    const receiptChanged = receiptUrl !== undefined && receiptUrl !== row.delivery_receipt_url;
    if (row.delivery_fee !== fee || receiptChanged) {
      // Gunakan nilai eksplisit (bukan COALESCE) agar null = clear receipt URL.
      const newReceipt = receiptUrl !== undefined ? receiptUrl : row.delivery_receipt_url;
      await pool.query(
        "UPDATE orders SET delivery_fee = $2, delivery_receipt_url = $3, updated_at = CURRENT_TIMESTAMP WHERE unique_code = $1",
        [code, fee, newReceipt]);
      await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "set_delivery_fee", JSON.stringify({ unique_code: code, delivery_fee: fee, delivery_receipt_url: receiptUrl })]);
    }
    return c.json({ status: "success", data: { delivery_fee: fee, delivery_receipt_url: receiptUrl ?? row.delivery_receipt_url } });
  });

  // Buat post FunFact/News/SoftSelling (opsional kait produk).
  const postSchema = z.object({
    title: z.string().min(1).max(200),
    body: z.string().min(1).max(10000),
    excerpt: z.string().max(300).nullish(),
    title_en: z.string().max(200).nullish(),
    body_en: z.string().max(2000).nullish(),
    excerpt_en: z.string().max(300).nullish(),
    tag: z.enum(["FunFact", "News", "Research"]),
    product_id: z.string().min(1).max(64).nullish(),
    image_url: imageUrlField,
    product_ids: z.array(z.string().min(1).max(64)).max(10).nullish(),
  });
  r.post("/posts", zValidator("json", postSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const body = c.req.valid("json");
    if (body.product_id != null) {
      const prod = await pool.query("SELECT 1 FROM products WHERE id = $1", [body.product_id]);
      if ((prod.rowCount ?? 0) === 0) {
        return c.json({ status: "error", code: "PRODUCT_NOT_FOUND", message: "Produk tidak ditemukan" }, 404);
      }
    }
    const pids = body.product_ids ?? [];
    for (const pid of pids) {
      const prod = await pool.query("SELECT 1 FROM products WHERE id = $1", [pid]);
      if ((prod.rowCount ?? 0) === 0) {
        return c.json({ status: "error", code: "PRODUCT_NOT_FOUND", message: "Produk tidak ditemukan" }, 404);
      }
    }
    const ins = await pool.query<{ id: string }>(
      "INSERT INTO posts (title, body, excerpt, title_en, body_en, excerpt_en, tag, product_id, image_url, product_ids) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
      [body.title, body.body, body.excerpt ?? null, body.title_en ?? null, body.body_en ?? null, body.excerpt_en ?? null, body.tag, body.product_id ?? null, body.image_url ?? null, pids],
    );
    const id = ins.rows[0]?.id ?? "";
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "create_post", JSON.stringify({ id })]);
    return c.json({ status: "success", data: { id } });
  });

  // Daftar post untuk kelola (read-only fields + EN presence dihitung frontend).
  r.get("/posts", async (c) => {
    const { rows } = await pool.query(
      "SELECT id, title, body, excerpt, title_en, body_en, excerpt_en, tag, product_id, image_url, product_ids, deleted_at, created_at FROM posts ORDER BY created_at DESC LIMIT 100",
    );
    return c.json({ status: "success", data: rows });
  });

  // Edit post penuh (skema sama dengan create).
  r.put("/posts/:id", zValidator("json", postSchema, (result, c) => {
    if (!result.success) return c.json({ status: "error", code: "VALIDATION_ERROR", message: "Input tidak valid" }, 400);
  }), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
    if (body.product_id != null) {
      const prod = await pool.query("SELECT 1 FROM products WHERE id = $1", [body.product_id]);
      if ((prod.rowCount ?? 0) === 0) {
        return c.json({ status: "error", code: "PRODUCT_NOT_FOUND", message: "Produk tidak ditemukan" }, 404);
      }
    }
    const pids = body.product_ids ?? [];
    for (const pid of pids) {
      const prod = await pool.query("SELECT 1 FROM products WHERE id = $1", [pid]);
      if ((prod.rowCount ?? 0) === 0) {
        return c.json({ status: "error", code: "PRODUCT_NOT_FOUND", message: "Produk tidak ditemukan" }, 404);
      }
    }
    const upd = await pool.query(
      "UPDATE posts SET title = $2, body = $3, excerpt = $4, title_en = $5, body_en = $6, excerpt_en = $7, tag = $8, product_id = $9, image_url = $10, product_ids = $11 WHERE id = $1 RETURNING id",
      [id, body.title, body.body, body.excerpt ?? null, body.title_en ?? null, body.body_en ?? null, body.excerpt_en ?? null, body.tag, body.product_id ?? null, body.image_url ?? null, pids],
    );
    if ((upd.rowCount ?? 0) === 0) {
      return c.json({ status: "error", code: "POST_NOT_FOUND", message: "Post tidak ditemukan" }, 404);
    }
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "update_post", JSON.stringify({ id })]);
    return c.json({ status: "success", data: { id } });
  });

  // Arsip lunak: hapus = set deleted_at (baris + views tetap; publik anggap tak ada).
  r.delete("/posts/:id", async (c) => {
    const id = c.req.param("id");
    const del = await pool.query("UPDATE posts SET deleted_at = CURRENT_TIMESTAMP WHERE id = $1 AND deleted_at IS NULL RETURNING id", [id]);
    if ((del.rowCount ?? 0) === 0) {
      const exists = await pool.query("SELECT 1 FROM posts WHERE id = $1", [id]);
      if ((exists.rowCount ?? 0) === 0) {
        return c.json({ status: "error", code: "POST_NOT_FOUND", message: "Post tidak ditemukan" }, 404);
      }
      return c.json({ status: "success", data: { id, archived: true } });
    }
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "archive_post", JSON.stringify({ id })]);
    return c.json({ status: "success", data: { id } });
  });

  // Kembalikan post terarsip.
  r.post("/posts/:id/restore", async (c) => {
    const id = c.req.param("id");
    const upd = await pool.query("UPDATE posts SET deleted_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id", [id]);
    if ((upd.rowCount ?? 0) === 0) {
      return c.json({ status: "error", code: "POST_NOT_FOUND", message: "Post tidak ditemukan" }, 404);
    }
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "restore_post", JSON.stringify({ id })]);
    return c.json({ status: "success", data: { id } });
  });

  // Lunaskan parent underpaid secara manual: syarat anak lunas menutup sisa.
  r.post("/orders/:code/settle-parent", async (c) => {
    const code = c.req.param("code");
    const result = await settleParent(pool, code);
    if (result === "not_found") {
      return c.json({ status: "error", code: "ORDER_NOT_FOUND", message: "Order tidak ditemukan" }, 404);
    }
    if (result === "invalid" || result === "insufficient") {
      return c.json({ status: "error", code: "INVALID_SETTLE", message: result === "insufficient" ? "Anak lunas belum menutup sisa" : "Hanya order underpaid yang bisa dilunaskan" }, 409);
    }
    await pool.query(`INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)`, [c.get("adminUser"), "settle_parent", JSON.stringify({ unique_code: code })]);
    return c.json({ status: "success", data: { status: "paid" } });
  });

  return r;
}
