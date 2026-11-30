# API.md — Dokumentasi Endpoint Lengkap

> **Status (2026-10-04):** Stack **Node 22 + Hono + TypeScript**, DB PostgreSQL 15 + Redis, pembayaran **QRIS semi-otomatis**. **iPaymu/Midtrans dicabut total** — tidak ada `/payment/create`, webhook, signature, `transaction_token`, atau `midtrans_transaction_id` di code. Ditulis dari code (`backend/src/routes/*`, `backend/src/app.ts`); bila ragu, code menang.

Base URL: `http://localhost:3000/api/v1` (pengembangan) atau domain produksi.

Semua respons memakai amplop `{status:"success",data}` atau `{status:"error",code,message}` (pesan Indonesia). Tidak ada pagination (`meta`) di endpoint mana pun. Tidak ada `204` — hapus mengembalikan `200 {removed:true}`.

---

## 1. Autentikasi & batas

- **Sesi pembeli = cookie `cart_id`** (`HttpOnly; SameSite=Lax; Path=/`). Diterbitkan otomatis saat `POST /cart/add`, `PUT /preferences`, atau `POST /posts/:id/view` bila belum ada. Riwayat/detail/thanks/top-up terikat sesi ini (ADR-0001): sesi lain → `404 ORDER_NOT_FOUND` seragam.
- **Admin = cookie `admin_session`** (12 jam) via `POST /admin/login`. Semua mutasi `/admin/*` wajib CSRF double-submit (`csrf_token` cookie + header `x-csrf-token`, dicek `GET /csrf`) + header `Origin`.
- **Internal** (`PUT /orders/:order_id/status`, `POST /internal/expire`): header `x-internal-key` = `INTERNAL_KEY`, selain itu `403 INTERNAL_ONLY`.
- **Rate-limit** per IP per 60 detik: `GET` 60, `POST` 20, `PUT` 10, `DELETE` 10 → `429 RATE_LIMITED`.

---

## 2. Endpoint Lengkap

### 2.0 Utilitas

#### `GET /health`
- **Response 200**: `{"status":"success","data":{"ok":true}}`.

#### `GET /csrf`
- **Response 200**: `{"status":"success","data":{"csrfToken":"…"}}` + set cookie `csrf_token`.

---

### 2.1 Menu / Kategori

#### `GET /categories`
- **Response 200**: `{"status":"success","data":[{"id":"cat_food","name":"…","description":"…"}]}`.

#### `GET /products`
- **Query**: `category`, `tag` — masing-masing **satu string**, maks 50, pola `[a-z0-9_-]` (salah → `400 VALIDATION_ERROR`). Tanpa `tag` ganda.
- **Response 200**: `{"status":"success","data":[{id,name,name_en,category_id,price,tags,image_url,description,description_en,source,is_active,nutrition:{...},allergens[]}]}`. Hanya `is_active = TRUE`. `source` = `seed_dev` (katalog bawaan) atau `admin`.

#### `GET /products/:id`
- Nonaktif/tak ada → `404 PRODUCT_NOT_FOUND`.

---

### 2.2 Keranjang (Cart)

Semua memakai cookie `cart_id`.

#### `POST /cart/add`
- **Body**: `{product_id, quantity 1–10, note? ≤200}`.
- Menerbitkan `cart_id` bila belum ada. Produk tak ada → `404 PRODUCT_NOT_FOUND`.
- **Response 200**: `{"status":"success","data":{item_id,product_id,quantity,note}}` (tanpa harga).

#### `GET /cart`
- **Response 200**: `{"status":"success","data":[{item_id,product_id,quantity,note}]}` (array telanjang; kosong → `[]`).

#### `PUT /cart/items/:item_id`
- **Body**: `{quantity 1–10, note?}`. Tak ada → `404 CART_ITEM_NOT_FOUND`.

#### `DELETE /cart/items/:item_id`
- **Response 200**: `{"status":"success","data":{"removed":true}}`. Tak ada → `404 CART_ITEM_NOT_FOUND`.

#### `POST /cart/checkout`
- **Body**: `{mode:"instant"|"scheduled", scheduled_at? ISO-offset, delivery_method:"pickup"|"delivery" (default pickup), delivery_address?, delivery_lat? -90..90, delivery_lng? -180..180}`.
- Aturan: `instant` + `scheduled_at` → `400 INVALID_SCHEDULE`; `scheduled` wajib ISO masa depan **≥24 jam** → `400 INVALID_SCHEDULE`; `delivery` wajib alamat 10–500 karakter, `pickup` alamat harus null → `400 INVALID_ADDRESS`.
- **Response 200**: `{mode, delivery_method, delivery_address, delivery_lat, delivery_lng, items}` (pratinjau; belum membuat order).

---

### 2.3 Order

#### `POST /orders`
- **Body**: `{items:[{product_id, quantity 1–10}] (tanpa `note` — selalu NULL), mode, scheduled_at?, delivery_method?, delivery_address?}`. Aturan jadwal/alamat sama seperti checkout. Total dihitung ulang server dari harga produk aktif.
- Produk tak ada → `404 PRODUCT_NOT_FOUND`.
- **Response 200**: `{order_id:"HP-YYMMDD-NNNN", items:[{item_id,product_id,quantity,note:null}], mode, scheduled_at, total_amount, paid_amount:null, status:"pending_payment", delivery_method, delivery_address, parent_code:null, donation_consent:false}`.

#### `GET /orders/mine?status=`
- Wajib cookie `cart_id` (tanpa cookie → `404 ORDER_NOT_FOUND`). `status` opsional; bila diisi harus salah satu `pending_payment|paid|underpaid|expired|failed|cancelled|preparing|ready|done`, selain itu `400 INVALID_STATUS`.
- Item: `{id, unique_code, ..., items:[{product_id,name,name_en,quantity}]}`.

#### `GET /orders/:order_id`
- Hanya pemilik sesi (`session_id == cart_id`), selain itu `404 ORDER_NOT_FOUND`. `delivery_address` **tidak** dikembalikan (PII tulis-saja).

#### `PUT /orders/:order_id/status` *(internal)*
- Header `x-internal-key`. **Body**: `{status: "paid"|"failed"|"expired"}`.

#### `POST /orders/:code/topup`
- Anak top-up untuk order `underpaid` level pertama (nominal = sisa). Syarat gagal → `404 ORDER_NOT_FOUND` (bukan pemilik) atau `409 INVALID_TOPUP` (bukan underpaid / sudah punya anak berjalan / sisa ≤ 0). Aktivitas me-reset jam expire parent.
- **Response 200**: `{order_id, unique_code, qr_url, nominal}`. Tabrakan kode → `500 CODE_COLLISION`.

---

### 2.4 QRIS

#### `POST /orders/generate-code`
- **Body**: `{donation_consent?: boolean}` (default false; overpay = donasi).
- Wajib `cart_id`: tanpa cookie → `400 NO_CART`; cart kosong → `400 CART_EMPTY`; total ≤ 0 → `400 INVALID_AMOUNT`. Nominal otoritatif dari cart sesi; cart dikosongkan dalam transaksi yang sama.
- **Response 200**: `{order_id, unique_code:"ORD-…", qr_url, nominal}`.

#### `GET /thanks?ref=`
- Wajib `ref` + cookie pemilik, selain itu `404 NOT_FOUND` seragam.
- **Response 200**: `{unique_code, nominal, paid_amount, donation_consent, qr_url, status}` (tanpa alamat/nama).

---

### 2.5 Post publik

#### `GET /posts`
- Terbaru dulu, maks 100. Item: `{id,title,body,excerpt,tag,product_id,image_url,product_ids,created_at}`.

#### `GET /posts/trending`
- 3 post (1 per tag `FunFact|News|Research`), ranking views distinct-session 30 hari + terbaru. Didaftarkan sebelum `/:id`.

#### `GET /posts/:id`
- Tak ada → `404 POST_NOT_FOUND`. Respons = post + `products:[{id,name,price,image_url}]` (gabungan `product_ids` + `product_id`).

#### `POST /posts/:id/view`
- Param wajib UUID (malformed → `404 POST_NOT_FOUND` tanpa sentuh DB). Idempoten per `(post_id, session_id)`. Menerbitkan `cart_id` bila belum ada.
- Post tak ada → `404 POST_NOT_FOUND`. **Response 200**: `{recorded:true}`.

---

### 2.6 Rekomendasi & preferensi

Kebutuhan: `diet|muscle|diabetes|allergy_free|low_sugar`.

#### `PUT /preferences`
- **Body**: `{needs: Need[]}` (1–5, unik). Selain itu → `400 INVALID_NEED`. Menerbitkan `cart_id` bila belum ada. UPSERT per session.
- **Response 200**: `{needs:[…]}`.

#### `GET /preferences`
- Tanpa cookie → `200 null`. Dengan cookie → `{needs:[…]}` atau `null`.

#### `GET /products/recommendations`
- Tanpa preferensi → 3 best-seller (agregat `order_items` atas order `done`, hanya produk aktif).
- Ada preferensi → 1 produk terbaik per need (maks 2 need pertama; diet = kalori terendah, muscle = protein tertinggi, diabetes/low_sugar = gula terendah, allergy_free = tanpa alergen) + best-seller pengisi hingga 3, dedupe. Need simpanan basi → fallback best-seller.
- Item: `{id,name,name_en,category_id,price,image_url}`.

---

### 2.7 Admin (`/api/v1/admin`, cookie `admin_session` + CSRF)

#### `POST /admin/login` / `POST /admin/logout`
- Body login `{username,password}`. Salah → `401 INVALID_CREDS`; terkunci sementara → `429 LOCKED`.

#### Produk
- `GET /admin/products` → semua (aktif + nonaktif).
- `POST /admin/products` `{id,name,category_id,price 1–10jt,tags?,image_url?,description?}`.
- `PUT /admin/products/:id` (tidak ada → `404 PRODUCT_NOT_FOUND`).
- `POST /admin/products/:id/deactivate|reactivate`.

#### Pesanan
- `GET /admin/orders?status=` (default `pending_payment`; allowed: `pending_payment|paid|underpaid|expired|failed|cancelled|preparing|ready|done`, selain itu `400 INVALID_STATUS`). Tanpa PII alamat. Maks 200.
- `GET /admin/orders/:code` → order + `items[]` + alamat bila delivery (PII, hanya di detail) + `settle_info: {sisa, anak_lunas, bisa} | null` (hanya untuk `underpaid` ber-`paid_amount`; syarat tombol Lunaskan).
- `POST /admin/orders/:code/advance` — maju-ketat `paid→preparing→ready→done`; lompat/mundur/tak dikenal → `409 INVALID_TRANSITION`.
- `POST /admin/orders/:code/mark-paid` `{paid_amount ≥1}` — hanya dari `pending_payment`; kurang → `underpaid`, cukup/lebih → `paid`. Idempoten (klik ganda = 1 transisi). Respons `{paid,changed,status}`.
- `POST /admin/orders/:code/settle-parent` — lunaskan parent `underpaid` manual; syarat anak lunas menutup sisa, selain itu `409 INVALID_SETTLE`.

#### Keuangan
- `GET /admin/expenses?month=YYYY-MM&include_voided=true|false` — daftar pengeluaran, default hanya baris aktif; maksimum 500.
- `POST /admin/expenses` — body `{expense_date: YYYY-MM-DD, category: raw_material|packaging|operational|transport|marketing|other, amount: integer ≥1, vendor: string, description: string, evidence_url: https URL atau path /...}`. Respons `201` dengan data pengeluaran.
- `POST /admin/expenses/:id/void` — body `{reason: string 3–500}`; membatalkan secara audit-preserving, bukan menghapus. Duplikat → `409 EXPENSE_ALREADY_VOID`.
- `GET /admin/accounting/summary?month=YYYY-MM` — ringkasan `{revenue,cogs,gross_profit,opex,net_profit,contribution_margin,break_even_nominal,paid_order_count,expense_count}`. `contribution_margin` berupa rasio, bukan persen.
- `GET /admin/accounting/export?month=YYYY-MM` — CSV harian dengan kolom `date,revenue,cogs,gross_profit,opex,net_profit,paid_order_count,expense_count`; read-only, tetap memerlukan sesi admin.
- Revenue dicatat satu kali pada parent order ekonomi setelah settlement; child top-up tidak membuat revenue kedua. Revenue, COGS, perubahan status, dan audit payment berada dalam satu transaksi.

#### Post
- `POST /admin/posts` `{title ≤200, body ≤10000, excerpt? ≤300, title_en? ≤200, body_en? ≤2000, excerpt_en? ≤300, tag: FunFact|News|Research, product_id?, image_url? ≤500, product_ids? ≤10}` (produk diverifikasi ada). Respons `{id}`.
- `GET /admin/posts` → semua post termasuk terarsip (kolom `deleted_at`), terbaru dulu, maks 100.
- `PUT /admin/posts/:id` (skema = create) → `{id}`; tak ada → `404 POST_NOT_FOUND`.
- `DELETE /admin/posts/:id` → arsip lunak (`deleted_at`, audit `archive_post`), baris + views tetap; sudah terarsip → `{id, archived:true}`; tak ada → `404 POST_NOT_FOUND`.
- `POST /admin/posts/:id/restore` → kembalikan (`deleted_at=NULL`, audit `restore_post`); tak ada/belum diarsip → `404 POST_NOT_FOUND`.
- Endpoint publik (`GET /posts`, `/trending`, `/:id`) menyembunyikan arsip; detail arsip → 404.

---

### 2.8 Internal

#### `POST /internal/expire`
- Header `x-internal-key`. Menutup order basi (`pending_payment`/`underpaid` lebih tua dari 2 jam) + audit `auto_expire`.
- **Response 200**: `{expired:n}`.

---

## 3. Status kode & error

| HTTP | `code` | Kapan |
|---|---|---|
| 200 | — | semua sukses (tidak ada 201/204) |
| 400 | `VALIDATION_ERROR` | zod gagal (query/body/param) |
| 400 | `INVALID_SCHEDULE` / `INVALID_ADDRESS` / `INVALID_STATUS` / `INVALID_NEED` | aturan order/filter/need |
| 400 | `NO_CART` / `CART_EMPTY` / `INVALID_AMOUNT` | generate-code |
| 401 | `UNAUTH` / `INVALID_CREDS` | belum login / kredensial salah |
| 403 | `INTERNAL_ONLY` / `CSRF_*` | kunci internal / CSRF-Origin |
| 404 | `NOT_FOUND` | route tak dikenal; `thanks`/`mine` lintas-sesi |
| 404 | `ORDER_NOT_FOUND` / `PRODUCT_NOT_FOUND` / `CART_ITEM_NOT_FOUND` / `POST_NOT_FOUND` | data tak ada atau bukan milik sesi |
| 409 | `INVALID_TOPUP` / `INVALID_TRANSITION` / `INVALID_SETTLE` | top-up / advance / settle ilegal |
| 429 | `LOCKED` / `RATE_LIMITED` | login terkunci / rate-limit |
| 500 | `INTERNAL` / `CODE_COLLISION` | kesalahan server / tabrakan kode |

---

## 4. Contoh Request (cURL)

### Menu + filter tunggal
```bash
curl "http://localhost:3000/api/v1/products?category=cat_food&tag=high-protein"
```

### Tambah ke keranjang (simpan cookie!)
```bash
curl -c jar -X POST "http://localhost:3000/api/v1/cart/add" \
  -H "Content-Type: application/json" \
  -d '{"product_id":"samp_001","quantity":2}'
```

### Buat pesanan terjadwal (pakai cookie jar)
```bash
curl -b jar -X POST "http://localhost:3000/api/v1/orders" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"product_id":"samp_001","quantity":1}],"mode":"scheduled","scheduled_at":"2026-12-01T10:00:00+07:00","delivery_method":"pickup"}'
```

### Generate kode QRIS + thanks
```bash
curl -b jar -X POST "http://localhost:3000/api/v1/orders/generate-code" \
  -H "Content-Type: application/json" -d '{"donation_consent":false}'
curl -b jar "http://localhost:3000/api/v1/thanks?ref=ORD-…"
```

### Trending + rekomendasi
```bash
curl "http://localhost:3000/api/v1/posts/trending"
curl -b jar "http://localhost:3000/api/v1/products/recommendations"
```

---

## 5. Catatan Penting untuk Developer

- **Jangan mengubah endpoint yang sudah disetujui** dalam `SPEC.md` tanpa persetujuan eksplisit.
- **Nominal otoritatif server** — jangan percaya harga dari klien; `total_amount`/`price_at_order` selalu dihitung ulang.
- **PII tulis-saja**: `delivery_address`/koordinat hanya di `POST`/`PUT` dan detail admin; tak pernah di list publik.
- **Tidak ada cross-contamination note** — respons produk hanya `allergens`, tanpa peringatan tambahan.
- **Pendekatan A (Minimal)** — endpoint add-on (calorie tracker, meal plan) belum didefinisikan.

---

## 6. Referensi Dokumen Lengkap

- `README.md` — Overview proyek dan cara run
- `AGENTS.md` — Aturan agent dan approval gate
- `PRD.md` — Persyaratan produk lengkap
- `DESIGN.md` — UI/UX lengkap
- `SPEC.md` — Spesifikasi teknis lengkap, schema, dan daftar "never do"
- `ARCHITECTURE.md` — Arsitektur sistem dan data flow
- `DATABASE.md` — Schema, migrasi, dan relasi
- `DEPLOYMENT.md` — Deployment produksi
- `TESTING.md` — Strategi testing
