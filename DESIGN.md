# DESIGN.md — UI/UX Lengkap

> **Status (`b9a25e1`):** Sistem visual **aktif di browser** adalah **pixel-bakery** (§17, `main.tsx`: `@fontsource/pixelify-sans` → `fonts.css` → `index.css` → `App` → `theme-pixel.css` → 5 `theme-bakery-*.css`). §1–§16 di bawah disimpan sebagai riwayat fondasi token & kontrak layout awal (termasuk tambahan Stage 2B & Stage 3 di §1.1–§1.2 serta `/faq` dan guard `VITE_INCLUDE_ADMIN`).

Aplikasi **Serenity** (Healthy Pre-Order) — fondasi awal terinspirasi Supabase (kanvas putih, emerald `#3ecf8e`, Inter) yang kemudian di-override oleh tema **pixel-bakery** (kanvas `#fbf1dc` / dark `#241a2b`, primer `#93c572`, ink `#3b2a24`, Pixelify Sans + Jersey 15 + Silkscreen).

Prinsip: hirarki bersih, aksen hijau terukur, produk (kartu menu + QR pembayaran) jadi elemen visual utama.

---

## 1. Filosofi Desain

- **Emerald langka.** `#3ecf8e` hanya untuk CTA terisi + aksen titik/pill. Selain itu monokrom.
- **Kanvas putih.** `#ffffff` default; `#fafafa` untuk band section bergantian. Tanpa gradien, tanpa foto full-bleed.
- **Teks near-black.** `#171717` (bukan hitam murni) untuk body; grey ladder untuk hierarki.
- **Rounded teknis.** Tombol 6px (square-ish, bukan pill), kartu 12px.

## 1.1 Admin Stok/Resep — Stage 2B

- Mode **Operate**: data stok tampil sebagai tabel rapat yang dapat digeser di layar kecil; form bahan dan koreksi stok berada di atas tabel agar aksi utama tetap dekat dengan saldo.
- Tab **Stok** menampilkan fisik, reserved, tersedia, minimum, dan HPP; warna error hanya menandai saldo di bawah minimum.
- Tab **Resep** memakai editor baris sederhana: pilih produk, pilih bahan, masukkan jumlah, simpan seluruh resep sekaligus. Tidak ada autosave parsial.
- Semua mutation memakai tombol disabled saat invalid/submitting, pesan `aria-live` untuk sukses, dan retry eksplisit untuk error pemuatan.
- **Teks near-black di atas emerald.** Tombol hijau memakai teks `#171717` (bukan putih) — khas Supabase, hijau terbaca "menyala".
- **Aksesibilitas.** Kontras body ≥ 4.5:1, target tap ≥ 36px, font body ≥ 16px.
- **Responsif mobile-first.**

## 1.2 Admin Keuangan — Stage 3

- Tab **Keuangan** memakai satu periode aktif (`YYYY-MM`), bukan filter tanggal bebas; ini menjaga ringkasan dan daftar pengeluaran membaca periode yang sama.
- Ringkasan menempatkan laba bersih sebagai angka utama, dengan revenue, COGS, laba kotor, Opex, margin kontribusi, BEP, dan jumlah order sebagai konteks sekunder. Tidak memakai grafik dekoratif atau metrik tanpa tindakan.
- Form pengeluaran berada di atas daftar pada layar kecil dan di kolom kiri pada desktop; daftar tetap berupa tabel yang dapat digeser horizontal.
- Pengeluaran void tetap terlihat saat toggle "Tampilkan yang dibatalkan" aktif, diberi status tersier dan alasan; aksi void meminta alasan eksplisit sebelum dikirim.
- Ekspor CSV adalah link sekunder dengan periode terlihat di label. State loading, kosong, error/retry, disabled, dan sukses memakai pola Admin Stok/Resep yang sama.

---

## 2. Palet Warna

### Brand & Aksen
| Nama | Hex | Penggunaan |
|---|---|---|
| `primary` (emerald) | `#3ecf8e` | CTA terisi, aksen titik, pill |
| `primary-deep` | `#24b47e` | State ditekan/hover tombol primer |
| `primary-soft` | `#4ade80` | Aksen ringan (badge sukses) |
| `accent-purple` | `#6b01c2` | Aksen langka (bukan tombol/sistem) |
| `accent-yellow` | `#ffdb13` | Indikator status/aksen (bukan sistem) |

### Surface
| Nama | Hex | Penggunaan |
|---|---|---|
| `canvas` | `#ffffff` | Latar halaman |
| `canvas-soft` | `#fafafa` | Band section bergantian / skeleton |
| `canvas-night` | `#1c1c1c` | Blok kode, panel gelap (mis. tampilan QR dark opsional) |
| `hairline` | `#dfdfdf` | Border 1px kartu/tabel |
| `hairline-strong` | `#c7c7c7` | Border emphasis / outline tombol sekunder |
| `hairline-cool` | `#ededed` | Divider halus |

### Teks
| Nama | Hex | Penggunaan |
|---|---|---|
| `ink` | `#171717` | Teks body utama (near-black) |
| `ink-mute` | `#707070` | Teks sekunder / helper |
| `ink-mute-2` | `#9a9a9a` | Teks tersier |
| `ink-faint` | `#b2b2b2` | Disabled / placeholder |
| `on-primary` | `#171717` | Teks di atas emerald (near-black, BUKAN putih) |
| `on-dark` | `#ffffff` | Teks di atas canvas-night |

Tanpa shadow berat; elevasi via hairline + shadow halus (lihat §Elevasi).

---

## 3. Tipografi

**Keluarga:** **Inter** (display weight 500 + body weight 400). Fallback `-apple-system, "Segoe UI", Roboto, sans-serif`. Circular (sumber Supabase) proprietary → Inter adalah analog open-source terdekat. Kode: mono sistem (`ui-monospace, Menlo, Monaco, Consolas, monospace`).

### Hierarki Token (skala geometris φ ≈ 1.618 dari 16px)

| Token | Ukuran | Berat | Line Height | Letter Spacing | Penggunaan |
|---|---|---|---|---|---|
| `display-xxl` | 68px | 500 | 1.1 | -2px | Hero (jarang di app ini) |
| `display-xl` | 42px | 500 | 1.1 | -1px | Pembuka section |
| `display-lg` | 42px | 500 | 1.15 | -1px | Judul halaman |
| `display-md` | 26px | 500 | 1.2 | -0.42px | Judul kartu / nominal |
| `heading-lg` | 26px | 500 | 1.2 | 0 | Heading ringkas |
| `heading-md` | 16px | 500 | 1.4 | 0 | Sub-heading |
| `body-lg` | 16px | 400 | 1.618 | 0 | Lead body |
| `body-md` | 16px | 400 | 1.618 | 0 | Body default |
| `button-md` | 16px | 500 | 1.0 | 0 | Label tombol |
| `caption` | 10px | 400 | 1.45 | 0 | Helper / footnote |
| `micro` | 10px | 400 | 1.45 | 0 | Pill / fine print |
| `code` | 16px | 400 | 1.5 | 0 | Konten kode / `unique_code` QRIS |

Rasio layout ikut φ: hero `1.618fr / 1fr`, grid konten `1.618fr / 1fr`, footer `2.618fr / 1fr / 1fr`. Spacing 8px TIDAK ikut (piksel harus bulat agar tajam); radius 6px ≈ 10/φ.

### Prinsip
- **Weight 500 untuk display** — terbaca engineered, bukan dekoratif. Jangan > 500.
- **Negative tracking pada display** (-1.92px @64px, mengecil proporsional) — merapatkan huruf jadi padat editorial.
- **Mono untuk kode** — tampilkan `unique_code` pesanan dalam mono.

---

## 3b. Spacing

Basis **8px** + sub-token halus. Semua jarak via token.

| Token | Nilai | Penggunaan |
|---|---|---|
| `--sp-xxs` | 2px | Pill padding vertikal |
| `--sp-xs` | 4px | Jarak terkecil |
| `--sp-sm` | 8px | Padding tombol vertikal, gap kecil |
| `--sp-md` | 12px | Padding input, gap medium |
| `--sp-lg` | 16px | Padding mobile, gap grid |
| `--sp-xl` | 24px | Padding desktop, gap grid besar |
| `--sp-xxl` | 32px | Padding internal kartu |
| `--sp-huge` | 64px | Pemisah section besar |

Section padding marketing/landing 64–96px; padding internal kartu 32px.

---

## 3c. Radius & Elevasi

**Radius:** `--r-xs` 4px (input, hairline tag) · `--r-sm` 6px (tombol, blok kode — radius tanda tangan) · `--r-md` 8px (kartu kompak) · `--r-lg` 12px (kartu produk/harga, mockup) · `--r-xl` 16px (modal) · `--r-full` 9999px (pill/avatar).

**Elevasi:**
| Level | Treatment | Penggunaan |
|---|---|---|
| 0 | datar + hairline 1px | kartu default |
| 1 | `0 1px 3px rgba(0,0,0,0.06)` | lift halus kartu |
| 2 | `0 8px 24px rgba(0,0,0,0.08)` | panel mengambang (QR, modal ringan) |
| 3 | `0 16px 48px rgba(0,0,0,0.12)` | modal overlay |

Depth lewat kartu + shadow halus, bukan gradien.

---

## 4. Layout & Struktur Halaman

### 4.1 Struktur Umum
```
┌─────────────────────────────────────────┐
│  Header — Logo + Kategori + Keranjang    │  (fixed, 60px; canvas + hairline bawah)
├─────────────────────────────────────────┤
│  Main (container ~1280px, padding 24px)  │
├─────────────────────────────────────────┤
│  Footer — Brand + link singkat           │  (canvas, ink-mute, caption)
└─────────────────────────────────────────┘
```
- **Header:** logo `Serenity` (ink, aksen titik emerald), nav kategori (Makanan/Dessert/Minuman Sehat), ikon keranjang + badge. Tombol/aksi utama = `button-primary-green`.
- **Footer:** nama app, tahun, 2 link (Tentang, Kontak).

---

## 5. Komponen UI Lengkap

### 5.1 Menu Page
**Layout:** `.grid-menu` 1 kolom (<641px, iPhone SE 375px aman) → 2 kolom (641–1024px) → 3 kolom (>1024px).

**ProductCard:** kartu `card-feature-light` — background `canvas`, border 1px `hairline`, radius `--r-lg` 12px, elevasi 0→1 saat hover. Foto 4:3 (`--r-md` atas). Nama `heading-md`, harga `body-md` weight 500, tag kecil = `pill-tag-soft`.

**FilterBar:** chip membungkus (`flex-wrap`, mobile-safe — bukan horizontal scroll). Chip aktif = `pill-tag-green` style (emerald, teks near-black); non-aktif = `pill-tag-soft`.

### 5.2 Product Detail Page
**Layout:** 2 kolom mulai 769px (foto kiri 50% + detail kanan 50%); <769px 1 kolom (foto atas). Foto `--r-lg`. Nama `display-md`, harga `display-md` weight 500, tabel nutrisi (`body-md`/`caption`), alergen daftar + ikon peringatan (`accent-yellow`/`ink-mute`). Tombol `+ Tambah ke Keranjang` = `button-primary-green`.

### 5.3 Cart Page
Daftar item (`.cart-row`: thumb 60px + nama + qty +/- + harga + hapus), ringkasan (`.cart-summary`: subtotal + total `display-md`), chip mode order & metode (`chip-toggle` aktif emerald). Tombol `Lanjut ke Pembayaran` = `button-primary-green`.

### 5.4 Checkout / Payment (QRIS Semi-Otomatis)
**iPaymu dicabut total.** Halaman `/checkout`: tombol `Bayar via QRIS` → `generate-code`. Halaman `/thanks?ref=`:
- Tampil **QR code quasi-statis** (`card-feature-light` / panel), **nominal** (`display-md`), **kode unik** (`code` mono).
- Badge status: `pill-tag-soft` "Menunggu pembayaran" (ink-mute) / emerald saat "Lunas".
- Polling status (5s, berhenti saat paid/cancelled, maks 60).
- Terikat sesi (ADR-0001): hanya pemilik `cart_id`; sesi lain → 404 seragam. Tampil kode+nominal+QR saja, tanpa alamat/nama.

### 5.5 Status Tracking (`/status/:code`)
Badge status minimal (Menunggu / Dibayar / Dibatalkan) + kode. Polling sama. Tanpa animasi berlebihan.

---

## 6. Komponen Interaktif (State)

| Komponen | Aktif | Hover | Disabled |
|---|---|---|---|
| `button-primary-green` | bg `primary`, teks `on-primary` (near-black), radius 6px, padding 8×16 | bg `primary-deep` | opacity 0.5 |
| `button-secondary-outline` | bg `canvas`, teks `ink`, border 1px `hairline-strong`, 6px | bg `canvas-soft` | opacity 0.5 |
| `button-link` | transparan, teks `ink`, `button-md` | underline | — |
| `text-input` | bg `canvas`, teks `ink`, border 1px `hairline`, 6px, padding 8×12 | border `ink-mute` | bg `canvas-soft`, teks `ink-faint` |
| `chip-toggle` aktif | bg `primary`, teks `on-primary`, border `primary` | `primary-deep` | — |
| `chip-toggle` non-aktif | bg `canvas`, teks `ink`, border `hairline-strong` | bg `canvas-soft` | — |
| `card-feature-light` | bg `canvas`, border `hairline`, radius 12px | elevasi 1 | — |

### Ukuran Tombol
Semua tombol `min-height: 36px` (tap target), radius `--r-sm` 6px, `button-md` (14/500). `btn-sm` padding 8×16 · `btn-md` 10×20 · `btn-lg` 12×24.

---

## 7. Navigasi & Routing

- `/` — Landing (hero + Rekomendasi + Bacaan pilihan + popup kebutuhan)
- `/menu` — Menu Page
- `/products/:id` — Product Detail
- `/cart` — Cart
- `/checkout` — Payment (QRIS)
- `/thanks?ref=` — Konfirmasi (terikat sesi ADR-0001; sesi lain → 404)
- `/status/:code` — Status Tracking
- `/riwayat` — Riwayat pesanan sesi
- `/funfact` — FunFact & News
- `/faq` — Pertanyaan umum (FAQ)
- `/posts/:id` — Detail post
- `/admin` — Admin (login session + kelola item + mark-paid + stok/resep + keuangan; dibundel hanya bila `VITE_INCLUDE_ADMIN !== "false"`)
- `*` — Not Found (404 seragam)

Routing berbahasa Inggris (sinkron `App.tsx`). Header tetap, tanpa sidebar.

---

## 8. Aksesibilitas & A11y

- Semua gambar `alt` deskriptif; tombol `aria-label` jelas; form `label` terkait.
- `:focus-visible` → `outline: 2px solid primary` (`#3ecf8e`), offset 2px.
- Kontras: `ink` di `canvas` ≈ 16:1; `ink-mute` di `canvas` ≈ 4.7:1 (body sekunder lolos). Emerald `#3ecf8e` + `on-primary` near-black ≈ 8:1 (lolos AA untuk teks tombol).
- Target tap ≥ 36px; input tinggi ≥ 36px.
- Tak bergantung warna saja (status selalu ada teks: "Menunggu", "Lunas").

---

## 9. Animasi & Transisi

Minimal: hover tombol (warna 150ms), fade halaman (opacity 200ms), perubahan warna badge status saat polling. Tanpa parallax/scroll-anim/lottie. `prefers-reduced-motion` → nonaktifkan transisi/animasi.

---

## 10. Responsif

Mobile-first, 5 tier (fix 375px anti horizontal-scroll).

| Tier | Lebar | Perubahan |
|---|---|---|
| Kecil | < 375px | 1 kolom, padding `--sp-lg`, body 16px |
| Besar (mobile) | 375–640px | 1 kolom, header 60px |
| Tablet kecil | 641–768px | grid 2 kolom |
| Tablet besar | 769–1024px | grid 2 kolom + detail 2 kolom |
| Desktop | > 1024px | grid 3 kolom, padding `--sp-xl`+ |

`.grid-menu`: 1→2→3 (641/1025). Gambar `max-width:100%`. Display stair-step 64→48→36→28px. Tombol ≥ 36×36px di mobile.

---

## 11. Do / Don't

**Do:** emerald hemat (1 tombol hijau per viewport); display weight 500 + negative tracking; tombol radius 6px; teks near-black di atas emerald; mono untuk `unique_code`; kartu produk radius 12px + hairline + shadow halus.

**Don't:** jangan tambah warna aksen sebagai warna sistem (purple/yellow hanya aksen langka); jangan display > weight 500; jangan tombol pill; jangan teks putih di atas emerald; jangan gradien atmosferik di hero.

---

## 12. Catatan Penting untuk Developer

- **iPaymu dicabut total** — pembayaran = **QRIS semi-otomatis** (QR statis + ref-matching + SOP manual `mark-paid` admin). Tidak ada embed/redirect.
- **Add-on calorie tracker & meal plan = NON-GOAL** (spec QRIS) — tidak didesain/diimplementasi.
- **Tidak ada cross-contamination note** (proses alergen terpisah higienis).
- **Supabase-inspired, bukan copy** — sistem visual (emerald/ink/white, Inter, rounded) diadaptasi; konten khas Supabase (dashboard/SQL/pricing) tidak dipakai. Setiap keputusan: "apakah ini memperjelas struktur?" Jika tidak, hapus.



---

## 13. Amandemen Redesign Profesional (2026-10-02, sign-off "A1 + setuju semua")

Menaikkan semua page ke level profesional di atas sistem token yang sama (emerald/ink/putih, Inter, rounded). **Deviasi tercatat vs versi awal:** §9 semula "tanpa scroll-anim" & §11 "jangan gradien atmosferik di hero" — kini diizinkan **reveal halus on-mount** + **hero split** (bukan gradien atmosferik; komposisi kartu/foto). Alasan: fondasi sudah bersih tapi terasa seperti katalog admin; hero + ikon SVG + komposisi stat memberi POV & craft. Class-name lama DIPERTAHANKAN agar 44 test FE hijau; tanpa dependency baru; ikon = SVG inline.

### 13.1 Ikon (SVG inline)
Komponen `Icon` dengan `name` → path SVG `stroke="currentColor"`, `width/height=1em`, `aria-hidden` kecuali diberi label. Ganti emoji (🛒 ⚠ ✓). Set awal: `cart`, `warning`, `check`, `arrow-right`, `leaf`, `clock`, `spark`. Ukuran via `font-size`/`--icon-sz`. Warna ikut teks.

### 13.2 Hero (MenuPage) — signature
Split 2 kolom (desktop) / stack (mobile): kiri = eyebrow + headline display (max 2 baris, weight 500, negative tracking) + subcopy 1 kalimat + CTA primer "Lihat Menu" (anchor ke section) + CTA sekunder; kanan = kartu produk unggulan "melayang" (foto + nama + harga + 1-2 stat gizi) dengan shadow-2. Latar `--canvas` polos (tanpa gradien atmosferik). `.hero`, `.hero-copy`, `.hero-eyebrow`, `.hero-visual`, `.hero-card`.

### 13.3 Stat-grid (DetailPage nutrisi)
Nutrisi dari tabel polos → grid kartu kecil: tiap sel = angka besar (mono/weight 500) + label mute + unit. `.stat-grid`, `.stat`, `.stat-num`, `.stat-label`. Tabel asli boleh tetap sebagai fallback a11y bila perlu, tapi tampilan utama stat-grid. Alergen → baris dengan `Icon warning`.

### 13.4 Footer
`.site-footer`: brand + tagline singkat, kolom tautan (Menu, Keranjang, kategori), baris bawah © + catatan "Pre-order makanan sehat". Hairline atas, teks mute, link hover ke ink.

### 13.5 Section & motion
`.section` (padding vertikal `--sp-huge` mobile→desktop), `.section-head` (eyebrow + judul). Motion: `.reveal` (opacity 0→1 + translateY 8px, 240ms ease, on-mount via class toggle, bukan scroll-observer berat) — dinonaktifkan `prefers-reduced-motion`. Hover kartu tetap shadow-1→2 terukur.

### 13.6 Header (revisi)
Struktur sama (fixed 60px) + ikon SVG keranjang (ganti emoji), badge jumlah tetap. Logo + nav kategori + aksi keranjang. Tetap hairline bawah.



---

## 14. Amandemen Perbaikan Pasca-Rilis (2026-10-02, sign-off "1 ya, 2 ya, 3 ya, 4 a, 5 bener")

Fokus produk dipertegas: **healthy sweet desserts & drinks** (brand tetap "Serenity", UI Bahasa Indonesia). Perubahan + **deviasi tercatat**:

1. **Copy reframe** — hero/footer dari "makanan sehat" → "dessert & minuman sehat rendah gula". Nama kategori DB (seed) tak diubah.
2. **Hero fallback quote** — "Menu segar menanti" diganti rotasi 5 quote Inggris bertema dessert/drink sehat (`HERO_QUOTES`, pilih acak saat mount) + kelas `.hero-quote`.
3. **Cart dedupe** — `addItem` menggabungkan produk+note sama (qty dijumlah, clamp 10) alih-alih baris baru. Bug logika, kini bertest.
4. **DEVIASI — Alамат pengiriman = peta interaktif (Leaflet + OpenStreetMap):**
   - **Dependency baru `leaflet` + `@types/leaflet` DIIZINKAN** (sebelumnya "no new deps"). Alasan: UX pin lokasi butuh map; Leaflet+OSM gratis tanpa API key. Di-code-split (dynamic import) → chunk terpisah ~43 kB gzip, hanya dimuat saat metode "delivery".
   - **PII LOKASI**: komponen `LocationPicker` mengambil koordinat (geolocation browser "Gunakan lokasi saya" / ketuk-geser pin) + reverse-geocode Nominatim (OSM) untuk teks alamat. Koordinat disimpan `orders.delivery_lat/lng` (migrasi 008, `numeric(9,6)`, nullable). Perlakuan PII: tulis-saja (tak dikembalikan di GET publik), retensi/hapus mengikuti `delivery_address`.
   - **Catatan integrasi**: `cart/checkout` menyimpan `delivery_lat/lng` ke `carts.checkout_choice` (migrasi 025), dan `POST /orders/generate-code` mem-persist koordinat beserta kontak dan metode kirim langsung ke baris `orders` (PII tulis-saja di publik, tampil hanya di detail admin). `POST /orders` legacy telah dihapus.
   - **Test**: Leaflet di-import dinamis + init peta dilewati di lingkungan test (`import.meta.env.MODE==="test"`), plus alias `leaflet`→stub di `vitest.config.ts`, agar jsdom tak memuat pustaka berat (OOM) — peta tak diuji unit, hanya runtime browser.
   - **Pesan galat lokasi (2026-10-17)**: permintaan lokasi tak lagi memaksa akurasi tinggi (`enableHighAccuracy: false`) — desktop tanpa GPS gagal bila akurasi tinggi diminta, sedangkan hasil kasar (IP/WiFi) sudah ditangani `shop.map.coarse`. Pesan `role="alert"` kini dibedakan per kode error: `shop.map.geoDenied` (izin situs ditolak), `shop.map.geoUnavailable` (layanan lokasi mati/tak tersedia), `shop.map.geoTimeout` (waktu habis); `shop.map.geoerror` tetap sebagai fallback. Verifikasi runtime browser 5 skenario (sukses + 3 kode error + tanpa provider).
   - **Kepatuhan Tile Usage Policy OSM (2026-10-17)**: peta 403 "Access Blocked" di live karena `globalHeaders` SWA memasang `Referrer-Policy: no-referrer` — kebijakan OSM melarang Referrer-Policy restriktif (`referer-stripping`) dan memblokir tanpa pemberitahuan. Kini `strict-origin-when-cross-origin` (permintaan lintas-situs hanya membawa origin, tanpa path/query — sama dengan default browser). URL tile jadi host polos `https://tile.openstreetmap.org/{z}/{x}/{y}.png` (tanpa `{s}`; subdomain lain "may be withdrawn without notice") + atribusi `© OpenStreetMap contributors` bertaut ke `openstreetmap.org/copyright`. Provider tidak di-hard-code di luar komponen (belum ada knob env — sengaja, tambahkan bila perlu ganti provider tanpa ubah kode).
   - **Stacking context & isolasi z-index (2026-10-17)**: kontrol dan layer internal Leaflet (zoom 1000, panes 200–700) sempat tembus menimpa dialog notifikasi "Izin lokasi" (`.need-popup`, semula z-index 60) dan header sticky. Ditangani dengan `isolation: isolate; position: relative; z-index: 0;` pada `.map-canvas` serta menaikkan `.need-popup` ke `z-index: 500`.
5. **UI** — `.filter-bar`: scroll horizontal mobile (scrollbar disembunyikan), chip aktif emerald tebal + shadow, wrap di desktop. `/cart`: layout 2 kolom (daftar item + aside sticky: Ringkasan & Waktu/pengambilan).
   - **Grid Rekomendasi match-parent (2026-10-17)**: `.facts-grid` di `theme-bakery-layout.css` diubah ke `repeat(auto-fit, minmax(min(100%, 260px), 1fr))` sehingga 3 kartu rekomendasi/bacaan membentang proporsional memenuhi kontainer `1200px` tanpa sisa kolom kosong di desktop.
   - **Scroll restoration / mulai dari header (2026-10-17)**: navigasi rute di mobile sempat meninggalkan posisi scroll di dekat footer halaman sebelumnya. Ditangani dengan komponen `ScrollToTop` di `App.tsx` yang memanggil `window.scrollTo(0, 0)` setiap kali `pathname` rute berganti.
   - **Footer konsisten tanpa kategori di semua page (2026-10-17)**: kolom kategori di `Footer` dihapus di seluruh halaman (termasuk MenuPage) agar tampilan footer seragam dan fokus pada identitas brand serta tautan eksplorasi utama. Tautan kategori tetap tersedia di `Header` yang mengarah langsung ke container `#menu`.
   - **Rasio foto kartu rekomendasi & bacaan 4:3 (2026-10-17)**: `.fact-photo` dan `img.fact-photo` diatur ke `aspect-ratio: 4 / 3; object-fit: cover;` agar kartu rekomendasi memiliki dimensi foto seragam dan sejajar rata terlepas dari rasio asli masing-masing foto.



---

## 15. Amandemen Admin Dashboard & Status Pemenuhan (2026-10-02, sign-off "2a ya, 2b preparing→ready→done, 3 ya")

1. **Status pemenuhan pesanan** (migrasi 009): alur admin `paid → preparing → ready → done` (maju-ketat; tolak lompat/mundur; transisi atomik aman-balapan; audit `advance_order`). CHECK diperluas (`preparing`, `done` ditambah; `ready` sudah ada). Nilai lama dipertahankan.
2. **Endpoint admin baru:** `GET /admin/orders/:code` (detail: item + alamat), `POST /admin/orders/:code/advance`. **PII:** `delivery_address`/koordinat hanya di **detail** (bukan di list `GET /admin/orders`).
3. **UI /admin dirombak jadi dashboard:** brand bar, tab **Pesanan / Produk**, filter status (chip), tabel pesanan terbaca, panel **detail** (item + alamat + aksi), tombol transisi berlabel ramah (Mulai Siapkan → Tandai Siap → Tandai Selesai). Produk: form tambah/edit + daftar. Class/label lama dipertahankan agar test hijau.
4. **Geolocation (map):** dilaporkan "tak bisa akses lokasi" di localhost → ditunda (akar kemungkinan bukan kode; secure-context localhost seharusnya izinkan — perlu investigasi perangkat/izin). Dicatat sebagai utang. **[SELESAI 2026-10-17]** Akar masalah ditemukan: (a) `enableHighAccuracy: true` membuat desktop tanpa GPS gagal, dan (b) satu pesan generik untuk semua kode error. Perbaikan: `enableHighAccuracy: false` + pesan per kode error (lihat amandemen §14 item 4 "Pesan galat lokasi"). Peta sendiri terbukti sehat di live (6/6 tile termuat, tanpa error console). Timeout dinaikkan ke 20s + cache 1m.
5. Verifikasi: BE 17 file hijau, FE 48/48, tsc+lint+build clean. Catatan isolasi test: admin.test pakai XFF unik + advance test per-test XFF (rate-limit POST 20/IP/60s).
6. **Pembatalan pesanan admin (2026-10-17)**: admin dapat membatalkan pesanan yang belum selesai (`pending_payment`, `underpaid`, `paid`, `preparing`, `ready`) melalui endpoint `POST /admin/orders/:code/cancel` dan tombol "Batalkan Pesanan" di panel detail Admin. Transisi berstatus `cancelled`, dicatat ke `audit_logs`, dan pesanan dengan status `done`/`cancelled` ditolak 409.

## 16. Amandemen Dark Theme + Header (2026-10-02, sign-off "gas")

1. **Dark theme** (pertama kali; light tetap default): override var via `[data-theme="dark"]` — `canvas #1c1c1c`, `canvas-soft #242424`, `ink #ededed`, `ink-mute #a1a1a1`, `hairline #333` / `strong #4a4a4a` / `cool #2a2a2a`; emerald + warning/error tetap. Semua komponen ikut otomatis (token var).
2. **Toggle** di header sebelah cart (ikon sun/moon); pilihan di `localStorage serenity-theme`; inline script di `index.html` set atribut sebelum paint (tanpa flash).
3. **Header center:** logo + nav kategori rata tengah sebagai grup; cart + toggle absolute kanan. Mobile (<641px) tetap kiri-kanan.
4. **Animasi kategori:** link aktif (`aria-current`, dari `?category=`) underline emerald tumbuh 150ms; hover fade warna.
5. **Loading:** skeleton saat boot admin (sesi valid tak flash form login); tema sinkron sejak render pertama.

## 17. Amandemen Dunia Pixel + i18n + Landing (2026-10-04)

Keputusan visual: dunia **pixel-bakery menang** atas Supabase-putih (merge `origin/feature/pixel-bakery-redesign` → master, rebase responsif). §1–§11 di atas = fondasi token; yang **efektif di browser** adalah override berikut (load-order `main.tsx`: fonts → `fonts.css` → `index.css` → `App` → `theme-pixel.css` → 5 `theme-bakery-*.css`; menang di specificity sama):
- Kanvas `#fbf1dc`, primer `#93c572`, ink `#3b2a24`, radius 0; font Pixelify Sans + Jersey 15 (`@fontsource/pixelify-sans`); dark: kanvas `#241a2b`.
- Header 64px + awning; sistem **Sprite** (`src/pixel/`: `palette.ts`, `productArt.ts` keyword→sprite, `HeroScene`, `CatMascot`, `Bunting`, `PastryRow`, data `foodA/B/C`, `bakeryA/B`, `icons`, `mascot`, `scene`, `signs`) — `Icon` SVG hanya untuk ikon UI kecil.
- Suara/fx: `src/fx/sound.ts` + `useSound.ts` + `SoundToggle` (persist `serenity-sound`).
- **Routing §7 dikoreksi**: `/` = Landing (bukan Menu); tambah `/menu`, `/riwayat`, `/funfact`, `/posts/:id`.
- **i18n**: 7 area kamus (`shell/menu/shop/orders/landing/funfact/post`), `useT()` + store modul + event `serenity:lang` (tanpa provider), persist `serenity-lang`. Semua page publik + komponen dwibahasa; **AdminPage tetap Indonesia** (tool internal, keputusan eksplisit).
- **Landing**: hero → Rekomendasi (3 card: 1 per need + best-seller `done`) → Bacaan pilihan (reuse `GET /posts/trending`); popup need multi-pilih sekali-tampil (`PUT /preferences {needs}`); section "Terbaru" dibuang.
