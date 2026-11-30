# Security Review — Stage 3 Accounting

Tanggal: 30-11-2026  
Scope: perubahan accounting/admin backend dan Admin Keuangan frontend.  
Metode: review source, regression tests, dependency audit; tanpa production probe dan tanpa perubahan Azure.

## Disposition

| Risiko | Status | Bukti / catatan |
|---|---|---|
| A01 Broken Access Control | Terkendali untuk Stage 3 | Semua route `/admin/*` memerlukan `sessionUser`; mutasi dilindungi CSRF + Origin. |
| A02 Security Misconfiguration | Backlog legacy | `INTERNAL_KEY` default di konfigurasi development dapat berbahaya bila terbawa deployment. |
| A03 Supply Chain | Terkendali | `npm audit --omit=dev --audit-level=high` backend bersih; dependency baru tidak ditambahkan. |
| A04 Cryptographic Failures / business payment integrity | Diperbaiki | Revenue parent/top-up tidak dihitung ganda; ledger idempoten. |
| A05 Injection | Terkendali | SQL berparameter; CSV field di-quote; React melakukan escaping text. |
| A06 Insecure Design | Diperbaiki | Underpaid parent hanya menghasilkan revenue setelah child settlement menutup sisa. |
| A07 Authentication Failures | Backlog legacy | Lockout dan trust terhadap `X-Forwarded-For` memerlukan hardening deployment/proxy. |
| A08 Data Integrity | Diperbaiki | Payment status, revenue/COGS, dan audit payment commit atomik. |
| A09 Logging & Alerting | Diperbaiki untuk payment | `mark_paid` dan `settle_parent` ditulis dalam transaksi yang sama dengan mutasi finansial. |
| A10 Exceptional Conditions | Terkendali untuk Stage 3 | Transaksi rollback pada error; query accounting memakai input bulan tervalidasi. |

## Temuan yang tidak dipatch

- **High — default `INTERNAL_KEY`**: deployment wajib menolak nilai kosong/default dan route internal wajib berada di jaringan tepercaya. Di luar scope Stage 3; jangan deploy dengan default.
- **Medium — lockout/rate-limit identity**: `X-Forwarded-For` hanya boleh dipercaya dari proxy yang dikonfigurasi; gunakan throttling account + source tepercaya. Legacy; backlog.
- **Medium — credential CI**: hapus plaintext-derived credential dari workflow, pindahkan ke secret per environment, lalu rotasi. Legacy; backlog.

## Regression proof

- Parent underpaid + child top-up menghasilkan satu revenue parent setelah settlement.
- Payment audit tetap memiliki action `mark_paid`/`settle_parent` dan berada dalam transaksi yang sama.
- Evidence link frontend hanya `https://` atau path lokal `/...`.
- Backend/frontend dependency audit tidak menemukan vulnerability high.
