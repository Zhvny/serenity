<div align="center">
  <img src="frontend/public/brand/logo-lockup-light.png" alt="Serenity" width="320" />

  **Serenity - Healthy Pre-Order**

  ![Vite 8](https://img.shields.io/badge/Vite-8-93c572) ![React 19](https://img.shields.io/badge/React-19-3f6f3c) ![Hono](https://img.shields.io/badge/Hono-API-93c572) ![PostgreSQL 15](https://img.shields.io/badge/PostgreSQL-15-3f6f3c)

  Bahasa: **Indonesia** · [English](README.en.md) · [中文](README.zh-CN.md)
</div>

Aplikasi pemesanan dan pre-order makanan sehat; makanan utama, dessert sehat, dan minuman sehat dalam satu menu, lengkap dengan info nutrisi dan alergen. Pembayaran via QRIS quasi-statis (verifikasi manual admin).

## Fitur Utama

- **Landing & Personalisasi** - hero pixel-bakery, Rekomendasi (preferensi kebutuhan + best-seller), Bacaan pilihan (`/funfact`, `/posts/:id`), dan halaman `/faq`.
- **Menu & Detail produk** - grid responsif 1→2→3 kolom + filter kategori/tag, nutrisi (kalori, protein, karbo, lemak, serat, gula) + alergen (kacang, susu, gluten, telur, seafood, kedelai), dwi-bahasa ID/EN.
- **Cart** - porsi, catatan, mode Instant/Scheduled, pickup/delivery (alamat via peta Leaflet/OSM), plus data kontak opsional.
- **Checkout QRIS** - Cloudflare Turnstile + honeypot + idempotency key, kode unik + nominal persis + QR, polling status; halaman `/thanks`, `/status/:code`, dan `/riwayat` terikat sesi (ADR-0001).
- **Admin** - login session (lockout + audit), kelola produk, daftar pending/ongkir/pembatalan, Tandai Lunas (`paid_amount`), fulfillment `paid → preparing → ready → done`. Pada branch `feature/stage-2-3-hardening` (`b9a25e1`), tersedia pula tab **Stok/Resep** (Stage 2) dan **Keuangan** (Stage 3; belum dideploy ke baseline produksi `a8370de`).
- **Keamanan** - session/CSRF/rate-limit/audit log; PII tulis-saja + TTL 30 hari; `INTERNAL_KEY` fail-fast di non-dev.

## Stack Teknologi

| Layer | Teknologi |
|---|---|
| Frontend | [Vite](https://vite.dev) 8 + [React](https://react.dev) 19 + React Compiler, react-router, fetch native, CSS token pixel-bakery (`DESIGN.md`), npm |
| Backend | Node 22 + [Hono](https://hono.dev) + TypeScript strict, `pg` Pool (parameterized), `zod`, `node --test` |
| Database | [PostgreSQL](https://www.postgresql.org) 15+ (migrasi bernomor + lock + checksum) |
| Pembayaran | QRIS quasi-statis (tanpa gateway) |
| Deploy | [Azure](https://azure.microsoft.com): Static Web Apps + Container Apps + PG Flexible + ACR + Key Vault |

## Struktur Direktori

```
serenity/
├── frontend/
│   ├── src/
│   │   ├── components/            # Header, FilterBar, ProductCard, LandingCard, Icon, Footer, LocationPicker, toggles, ErrorBoundary
│   │   ├── pages/                 # Landing, Menu, Detail, Cart, Checkout, Thanks, Status, History, FunFact, Faq, PostDetail, Admin, NotFound (+ *.test.tsx)
│   │   ├── pixel/ & fx/           # Sprite ASCII->SVG + audio feedback
│   │   ├── i18n/                  # kamus ID/EN
│   │   ├── services/api.ts        # fetch wrapper + api.test.ts
│   │   └── theme-*.css            # token pixel-bakery (load order di main.tsx)
│   └── index.html
├── backend/
│   ├── src/
│   │   ├── routes/                # menu, cart, orders, qris, posts, recommend, internal, admin.ts
│   │   ├── services/              # menu, cart, orders, adminAuth, turnstile, idempotency, inventoryReservations, accounting, contact, recommend
│   │   ├── repos/                 # products, inventory, accounting
│   │   ├── db/{pool,redis}.ts     # PG pool + Redis fail-open
│   │   └── middleware/{csrf,security}.ts
│   ├── migrations/                # 001–033 (*.sql + *.down.sql; 001–031 di produksi a8370de) + seed_*.sql
│   ├── scripts/migrate.js         # runner bernomor + lock + checksum
│   └── tests/                     # 30 file node --test (admin, cart, orders, qris, inventory, accounting, security, e2e…)
├── infra/                         # azure.sh (provisioning), db-roles.sql (2-role), pii-ttl.sql, restore-test.sh
├── .github/workflows/deploy.yml   # CI: lint → verify → acr build → migrasi → rollout → SWA
└── README.md
```

Jelajahi kode: [frontend](frontend/) · [backend](backend/) · [infra](infra/) · [CI deploy](.github/workflows/deploy.yml)

## Cara Run (Development)

Prasyarat: Node.js 22+, PostgreSQL 15+, Redis (opsional, rate-limit fail-open / `RATE_LIMIT_STORE=memory`).

```bash
# Database
createdb serenity

# Backend (:3000) — siapkan backend/.env (lihat docs/env-reference.md)
cd backend/
npm ci
npm run migrate
psql "$DATABASE_URL" -f migrations/seed_dev.sql   # opsional
npm run dev

# Frontend (:5173), terminal lain
cd frontend/
npm install
npm run dev   # VITE_API_URL default http://localhost:3000/api/v1
```

Verifikasi: `npm test` (30 file backend `node --test`, 33 file frontend Vitest) + `tsc` + lint.

## License

`MIT LICENSE` (Copyright © 2026 Serenity).
