# Hope Veterinary Services — Technical Handbook

Hope Veterinary Services is an offline-first veterinary clinic, pharmacy, livestock healthcare, and practice management web application (PWA) built for **Hope Veterinary Services** in **Abaita Ababiri, along Entebbe Road, Entebbe, Uganda**.

> **Important Backend Note (PostgreSQL + Firebase Auth, not Supabase)**
> This codebase uses **PostgreSQL (Cloud SQL)** managed with **Drizzle ORM**, **Express 4**, and **Firebase Authentication** (NOT Supabase). There is no Supabase client, Supabase Storage bucket, or PostgreSQL Row Level Security (RLS) policy file in this repository. All authorization is enforced server-side in Express middleware (`src/middleware/auth.ts`) and route handlers (`src/routes/*.ts`).

---

## A. Project Overview

### What the system does
The platform serves three distinct environments from one React SPA and Express backend:

1. **Public Website (`/`, `/about`, `/veterinarian`, `/services`, `/services/:slug`, `/on-call`, `/shop`, `/blog`, `/book`, `/contact`, `/privacy`, `/terms`)**
   - Presents clinic services, Mukisa Isa's portfolio, public veterinary shop catalogue (expired stock hidden, unapproved prices hidden), animal health blog, approved client testimonials, interactive location map, appointment booking with live slot availability, urgent on-call requests, and general enquiries.
2. **Staff & Operations Portal (`/portal`)**
   - Permission-gated workspace for administrators, veterinarians, assistants, pharmacists, shop attendants, cashiers, accountants, inventory managers, and receptionists.
   - Includes Dashboard Overview, Appointments/On-Call/Messages, Animal Patients & Unified Profiles (with QR codes), Clinical Workflows (consultations, prescriptions, vaccinations, dewormings, lab orders, surgeries, hospitalisations, follow-ups), Farm Visits, Pharmacy Catalogue & Batches, Point of Sale (POS) & Returns, Stock Movement Ledger, Suppliers & Purchase Orders (GRNs), Finance Hub (invoices, payments, verification, reversal-only ledger, cash registers, financial reports), Employees & Dynamic RBAC, Website/Portfolio CMS, and the Offline Sync & Device Security Center.
3. **Customer Portal (`/customer`)**
   - Strictly tenant-isolated self-service portal (`customers.user_id = users.id`).
   - Clients manage their registered pets/livestock, print QR-coded digital health passports, book/reschedule/cancel appointments, submit on-call requests, browse the public shop, review invoices/payment verification status, and receive upcoming care reminders.

### Technology Stack
| Layer | Technology |
| :--- | :--- |
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide icons, React Hook Form + Zod, Recharts, `qrcode`, `@vis.gl/react-google-maps` |
| Backend | Node.js, Express 4 (`server.ts`, executed via `tsx`) |
| Database | PostgreSQL (Cloud SQL) via `pg` Pool & Drizzle ORM (`src/db/schema.ts`, 48 tables & 6 enums) |
| Authentication | Firebase Authentication (Google Sign-In popup + Email/Password) verified server-side with `firebase-admin` |
| File Uploads | Local server filesystem (`uploads/` directory served at `/uploads`) |
| Offline-First | IndexedDB via Dexie.js (`hope_veterinary_offline_db` v7) + custom sync queue (`src/lib/sync-engine.ts`) |
| PWA | `vite-plugin-pwa` (Workbox service worker, `registerType: 'prompt'`, runtime caching) |

### General Architecture
A single Express server (`server.ts`) serves `/api/*` endpoints, `/uploads`, `/robots.txt`, and `/sitemap.xml`. In development it mounts Vite middleware; in production it serves the built `dist/` bundle with SPA fallback routing. When offline, the browser serves cached UI/assets from Workbox, reads/writes records in IndexedDB (Dexie), and automatically synchronises queued mutations once connectivity returns. See `SYSTEM_ARCHITECTURE.md` for full diagrams.

---

## B. Project Folder Structure

```text
/
├── server.ts                         # Express entry point, core API routes, /api/sync/push, Vite/static host
├── index.html                        # HTML shell, SEO meta tags, Google Fonts, Schema.org JSON-LD
├── vite.config.ts                    # Vite + Tailwind v4 + VitePWA manifest & Workbox caching + asset copy plugin
├── tsconfig.json                     # TypeScript compiler config (paths alias @/* -> ./*)
├── package.json                      # Dependencies & npm scripts
├── metadata.json                     # Application name/description metadata
├── firebase-applet-config.json       # Public Firebase Web SDK config & projectId (no private keys)
├── .env.example                      # Template of required server environment variables
├── public/                           # Static root icons & SEO files
│   ├── icon.svg                      # Vector favicon & app icon
│   ├── apple-touch-icon.png          # iOS home screen icon
│   ├── pwa-192x192.png               # PWA 192x192 icon
│   ├── pwa-512x512.png               # PWA 512x512 icon
│   ├── pwa-maskable-512x512.png      # Android maskable icon
│   ├── robots.txt                    # Static robots fallback
│   └── sitemap.xml                   # Static sitemap fallback
├── uploads/                          # Runtime local storage for uploaded photos & attachments
└── src/
    ├── main.tsx                      # React bootstrap & global Google Maps quota error trap
    ├── App.tsx                       # History API router (/portal, /customer, public pages) & global banners
    ├── index.css                     # Tailwind CSS v4 @import and @theme design tokens (colors & fonts)
    ├── assets/images/                # Bundled clinic, livestock, poultry, pet, and pharmacy photographs
    ├── config/
    │   ├── business.ts               # Static business details, phones, WhatsApp, doctor bio, photo paths
    │   ├── rbac.ts                   # Master permission catalog (42 permissions) & 10 built-in role seeds
    │   └── services-catalog.ts       # Default 12 service detail pages, shop categories, blog & on-call lists
    ├── contexts/
    │   └── AuthContext.tsx           # Firebase Auth <-> /api/auth/me <-> offline profile, lock & RBAC helpers
    ├── hooks/
    │   ├── useOnlineStatus.ts        # Tracks navigator.onLine and online/offline events
    │   ├── usePageSeo.ts             # Dynamically updates <title>, OG/Twitter tags & canonical URL
    │   ├── usePWAInstall.ts          # Captures beforeinstallprompt & detects standalone / iOS Safari
    │   └── useSyncStatus.ts          # Live Dexie queue counts, reconnect auto-sync & 30s retry timer
    ├── db/
    │   ├── index.ts                  # pg.Pool singleton & Drizzle ORM client
    │   ├── schema.ts                 # Authoritative PostgreSQL schema (6 enums, 48 tables, relations)
    │   ├── users.ts                  # User provisioning, ADMIN_BOOTSTRAP_EMAIL, role seeding, audit logs
    │   └── drizzle.config.ts         # Drizzle Kit migration config (uses SQL_ADMIN_* credentials)
    ├── middleware/
    │   └── auth.ts                   # requireAuth, device/session tracking, requireRole, requirePermission
    ├── lib/
    │   ├── firebase.ts               # Client Firebase Auth SDK & authFetch() helper
    │   ├── firebase-admin.ts         # Server Firebase Admin ID token verifier
    │   ├── offline-db.ts             # Dexie schema (hope_veterinary_offline_db v7) & safe cache clearing
    │   ├── sync-engine.ts            # queueOfflineMutation, flushSyncQueue, pullPermittedOfflineSnapshot
    │   ├── offline-security.ts       # PBKDF2-SHA256 Quick-Unlock PIN, auto-lock & session expiry
    │   └── utils.ts                  # cn(), formatUgx(), createMutationId()
    ├── types/
    │   └── domain.ts                 # Shared TypeScript interfaces, labels & REVENUE_STREAMS constant
    ├── routes/
    │   ├── phase4.ts                 # Services CMS, admin products, rate-limited public photo uploads
    │   ├── phase5.ts                 # Public appointments, availability, lookup, contact & staff triage
    │   ├── phase6.ts                 # Logout, dashboard overview, staff directory, RBAC, sessions, devices
    │   ├── phase7.ts                 # Patients, consultations, prescriptions, vaccinations, labs, surgeries, wards
    │   ├── phase8.ts                 # Pharmacy categories, batches, stock ledger, POS, returns, suppliers, GRNs
    │   ├── phase9.ts                 # Expenses, invoices, payments, reversals, cash registers, finance reports
    │   ├── phase10.ts                # Strictly isolated Customer Portal API & QR health passports
    │   ├── phase11.ts                # /sync/pull, /sync/upload-file, farms, farm visits & offline handlers
    │   └── portfolio.ts              # Public & admin veterinarian portfolio CRUD + image uploads
    └── components/
        ├── ui/                       # Button & form field primitives (button.tsx, fields.tsx)
        ├── shared/                   # OfflineBanner, PWAInstallButton, PWAUpdatePrompt, SafeImage, SessionLockOverlay
        ├── public/                   # Public pages, SiteLayout/BrandLogo, LocationMap, ServiceRequestForm
        ├── portal/                   # All 19 Staff Portal management modules
        └── customer/                 # CustomerPortalShell & CustomerPortalSections
```

Other existing documentation files in the project root: `DATABASE_SCHEMA.md`, `DATABASE_DOCUMENTATION.md`, `CUSTOMISATION_GUIDE.md`, `SYSTEM_ARCHITECTURE.md`, `DEPLOYMENT_GUIDE.md`, `USER_GUIDE.md`, `PROJECT_PROGRESS.md`, `TESTING_REPORT.md`.

---

## C. Installation and Development Setup

### 1. Required software
- **Node.js** (modern LTS compatible with Express 4, Vite 8, and `tsx`)
- **npm** (or **Bun**, as `bun.lock` is present; all scripts use standard `package.json` commands)
- **PostgreSQL** database (Cloud SQL or local PostgreSQL accessible via `SQL_HOST`)
- **Firebase project** configured with Firebase Authentication (Google & Email/Password providers)

### 2. Install dependencies
```bash
npm install
```

### 3. Configure environment variables
Copy `.env.example` to `.env` (never commit `.env` to Git) and configure:
- `SQL_HOST` — PostgreSQL host or Cloud SQL Unix socket path (`/app/cloudsql/<project>:<region>:<instance>`)
- `SQL_USER` — Application read/write PostgreSQL user
- `SQL_PASSWORD` — Password for `SQL_USER`
- `SQL_DB_NAME` — Target database name (e.g. `cloud_sql_development_database`)
- `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` — Schema migration credentials (used **only** by `src/db/drizzle.config.ts`)
- `APP_URL` — Public base URL (used for `/robots.txt` and `/sitemap.xml`)
- `GEMINI_API_KEY` — Defined in `.env.example` for platform runtime injection (unused by clinic CRUD directly)
- Optional notification provider variables referenced in `src/routes/phase5.ts`: `SMTP_HOST`, `RESEND_API_KEY`, `SMS_API_KEY`, `AFRICAS_TALKING_API_KEY` (when unset, WhatsApp `wa.me` confirmation links are provided as fallback).

### 4. Connect PostgreSQL & push schema
Apply the Drizzle schema in `src/db/schema.ts`:
```bash
npx drizzle-kit push --config=src/db/drizzle.config.ts --force
```
On first server startup, `server.ts` automatically runs idempotent seeders for built-in RBAC roles, animal species, product categories, and expense categories.

### 5. Connect Firebase Authentication
Client configuration and backend `projectId` are read from `firebase-applet-config.json`. Replace that file only if migrating to a different Firebase project, and update `ADMIN_BOOTSTRAP_EMAIL` in `src/db/users.ts` if changing the initial administrator account.

### 6. Start the development server
```bash
npm run dev
```
This runs `tsx server.ts` on `http://0.0.0.0:3000` with Vite middleware enabled.

### 7. Type-check, build, and preview production
```bash
npm run lint      # Runs tsc --noEmit
npm run build     # Runs vite build + copies src/assets/ into dist/src/assets/
npm run start     # Runs tsx server.ts (serves dist/ when NODE_ENV=production)
npm run preview   # Previews static frontend build via vite preview (no /api backend)
```

---

## D. Customising Business Information

| Item | Where to change it | Notes |
| :--- | :--- | :--- |
| Business name & short name | `src/config/business.ts` (`BUSINESS.name`, `BUSINESS.shortName`), `vite.config.ts` (`manifest.name`, `manifest.short_name`), `index.html` (`<title>`, meta tags, JSON-LD), `metadata.json` | Used across header, footer, POS receipts, and printable clinical documents. |
| Logo | `src/components/public/SiteLayout.tsx` (`BrandLogo`) | Inline SVG logo used across public navigation and footer. |
| Favicon & app icons | `public/icon.svg`, `public/apple-touch-icon.png`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/pwa-maskable-512x512.png` | Referenced by `index.html` and `vite.config.ts`. Keep filenames intact or update both files. |
| Phone numbers & WhatsApp links | `src/config/business.ts` (`BUSINESS.phones`) and `index.html` JSON-LD `telephone` | Each phone entry holds `display`, `href` (`tel:`), `whatsappHref` (`https://wa.me/...`), and `raw`. Also update the fallback error string in `server.ts` (`POST /api/service-requests`). |
| Email address | Not hardcoded in `BUSINESS` by default | Add or manage contact messaging via `src/components/public/AppointmentsAndContactPages.tsx` (`ContactPage`). |
| Physical location & map | `src/config/business.ts` (`location`, `streetAddress`, `city`, `country`), `index.html` JSON-LD, `src/components/public/LocationMap.tsx` | Update address strings and map coordinates inside `LocationMap.tsx`. |
| Opening hours & social links | Portal -> Website CMS (`src/components/portal/CmsManager.tsx`) -> stored in `site_settings` table (`public_website_settings`) | Dynamically served by `GET /api/public/settings`. Hidden when blank. |
| Website copy & footer | `src/components/public/HomePage.tsx`, `src/components/public/SecondaryPages.tsx`, `src/components/public/SiteLayout.tsx` | Footer pulls live `settings` and `BUSINESS` constants automatically. |
| Invoices, receipts & clinical prints | `src/components/portal/PosTerminal.tsx`, `src/components/portal/FinanceHub.tsx`, `src/components/portal/ClinicalDocuments.tsx`, `src/components/portal/InventorySuppliersReports.tsx` | Import `BUSINESS` from `src/config/business.ts` so updating `BUSINESS` updates print headers. |

---

## E. Customising the Veterinarian's Portfolio

Portfolio information combines **static defaults** (used immediately and offline) with **database-managed CMS records**:

- **Static defaults (`src/config/business.ts` -> `BUSINESS.doctor`, and `index.html` JSON-LD):**
  - Name (`Mukisa Isa`), default role/designation, years of experience (`Five years in the veterinary field`), college (`Bukalasa Agricultural College`), short intro, biography, and default areas of practice.
- **Database / Admin Portal overrides (`CmsManager.tsx` -> `site_settings`):**
  - `doctorPortraitUrl` (professional photograph), `doctorDesignation`, `doctorIntro`, `doctorBioOverride`.
- **Database / Admin Portal CRUD (`PortfolioCmsManager.tsx` -> `src/routes/portfolio.ts`):**
  - **Education, training & workshops** (`portfolio_education`)
  - **Employment history & achievements** (`portfolio_experience`)
  - **Areas of practice** (`portfolio_practice_areas`)
  - **Case studies** (`portfolio_cases`) — **strictly hidden** from the public website unless both `customerConsent` AND `isPublished` are `true`.
  - **Photo gallery** (`portfolio_gallery`) — uploaded photos stored in `uploads/`.

---

## F. Customising the Website Design

- **Primary/secondary colors & fonts:** Edit the `@theme` block in `src/index.css` (`--color-forest-*`, `--color-sage-*`, `--color-gold-*`, `--color-ink-*`, `--color-canvas`, `--font-display`, `--font-sans`, `--font-mono`). Update the Google Fonts `<link>` in `index.html` if changing font families, and `theme_color` / `background_color` in `vite.config.ts` and `index.html`.
- **Buttons & form controls:** Edit `src/components/ui/button.tsx` (`buttonVariants`) and `src/components/ui/fields.tsx` (`Input`, `Textarea`, `Select`, `Label`).
- **Navigation, header, footer & mobile drawer:** Edit `src/components/public/SiteLayout.tsx` (public), `src/components/portal/PortalShell.tsx` (staff portal), and `src/components/customer/CustomerPortalShell.tsx` (customer portal).
- **Page sections, cards, spacing & responsive layout:** Edit the relevant Tailwind utility classes in `src/components/public/*.tsx`.
- **Static photography:** Replace or add image files inside `src/assets/images/` and update `PHOTO_ASSETS` in `src/config/business.ts`. Vite's `copy-unbundled-src-assets` plugin in `vite.config.ts` automatically copies `src/assets/` into `dist/src/assets/` during `npm run build`.

---

## G. Managing Veterinary Services

- **CMS-controlled (recommended):** In **Staff Portal -> Catalog & Services CMS** (`src/components/portal/CatalogCmsManager.tsx` -> `ServicesEditor`), users with `admin` or `veterinarian` roles can add, edit, reorder (`sortOrder`), publish/unpublish, or remove service pages stored in `services_content`.
- **Static fallbacks / initial catalog:** `src/config/services-catalog.ts` (`DEFAULT_SERVICE_PAGES`, 12 services) provides offline/default content and feeds `/sitemap.xml` in `server.ts`. Summary cards on the home page read `DETAILED_SERVICES` from `src/config/business.ts`.
- **On-call emergency scenarios:** Edit `ON_CALL_SCENARIOS` in `src/config/services-catalog.ts` and `src/components/public/OnCallPage.tsx`.
- **Available service types on booking:** Edit `src/components/public/AppointmentsAndContactPages.tsx` and `src/components/public/ServiceRequestForm.tsx` if adding custom service dropdown options.

---

## H. Managing the Veterinary Shop & Inventory

- **Categories:** 13 official categories are seeded into `product_categories` by `ensureDefaultProductCategories()` (`src/routes/phase8.ts`). Manage custom categories via the Pharmacy Catalogue manager (`src/components/portal/PharmacyCatalogBatches.tsx`). Public filter labels are in `FULL_SHOP_CATEGORIES` (`src/config/services-catalog.ts`).
- **Products, prices & images:** Manage via **Portal -> Pharmacy & Shop** (`PharmacyCatalogBatches.tsx`) or **Portal -> Catalog CMS** (`ProductsEditor` in `CatalogCmsManager.tsx`). Public catalog (`GET /api/public/catalog`) hides expired items and masks `sellPriceUgx` whenever `priceApproved` is `false`.
- **Batches, expiry & alerts:** `product_batches` tracks manufacturing date, expiry date, supplier, purchase cost, quantity received/remaining, and storage location. `NEAR_EXPIRY_DAYS = 60` (`src/routes/phase8.ts`) drives near-expiry warnings; expired batches are blocked from normal POS checkout.
- **Suppliers, purchases & GRNs:** Managed in `src/components/portal/InventorySuppliersReports.tsx` (`suppliers`, `purchases`, `purchase_items`, `supplier_payments`). Receiving a purchase order creates batch stock and updates `suppliers.balance_ugx`.
- **Sales & receipts:** Processed in `src/components/portal/PosTerminal.tsx` -> `POST /api/pos/checkout` (or queued offline and synced later). Returns create records in `sale_returns`.
- **Preserving stock movement integrity:** **Every** change to `products.stock_qty` MUST also insert an immutable ledger entry in `stock_transactions` with `transaction_type`, `quantity_change`, and `balance_after`. Never overwrite `stock_qty` directly without writing a ledger row, or inventory audits and valuations will drift.

---

## I. Customising Users and Permissions

- **Built-in roles (10):** Defined in `src/config/rbac.ts` (`BUILTIN_ROLES`) and seeded into `rbac_roles`: `admin`, `veterinarian`, `veterinary_assistant`, `pharmacy_attendant`, `shop_attendant`, `cashier`, `accountant`, `inventory_manager`, `receptionist`, and `customer`.
- **Granular permissions (42):** Listed in `PERMISSION_CATALOG` (`src/config/rbac.ts`).
- **Modifying permissions or adding custom roles:** Use **Staff Portal -> Employees & Roles** (`src/components/portal/EmployeesRbacManager.tsx`). Changes take effect immediately on the server without code edits.
- **Adding a new permission in code:**
  1. Add the key to `PERMISSION_CATALOG` in `src/config/rbac.ts`.
  2. Protect the backend endpoint with `requirePermission('your.new.key')` in `src/routes/*.ts`.
  3. Gate UI navigation/actions with `hasPermission('your.new.key')` from `useAuth()`.
- **Authentication & admin protection:**
  - `requireAuth` (`src/middleware/auth.ts`) verifies Firebase ID tokens on every protected route, blocks deactivated users (`is_active = false`) and blocked devices (`user_devices.is_blocked = true`), and rejects remotely revoked sessions (`SESSION_REVOKED`).
  - `admin` always bypasses permission checks so administrators cannot accidentally lock themselves out.
  - Pre-registering a staff email creates a `users` row with `uid = 'pending:<email>'`, which is automatically claimed when that person signs in with Firebase Auth.
- **Security precaution:** Frontend `hasPermission()` checks are for UI convenience only. Always enforce access checks on the backend Express route.

---

## J. Database and PostgreSQL Guide

Full table-by-table documentation lives in **`DATABASE_DOCUMENTATION.md`**. Summary:
- **Engine:** PostgreSQL (`public` schema), Drizzle ORM (`src/db/schema.ts`), **6 enums**, **48 tables**.
- **Access Control (instead of RLS):** Because connections go through Express (`server.ts`) using `SQL_USER`, row-level authorization is enforced in Express route handlers (for example, `src/routes/phase10.ts` filters strictly by `resolveOwnCustomer(req.appUser)` via `customers.user_id`).
- **File storage (instead of Supabase Storage):** Uploaded photos/PDFs are stored on the server disk inside `uploads/` and served at `/uploads/<filename>`.
- **Migrations:** Update `src/db/schema.ts`, then run `npx drizzle-kit push --config=src/db/drizzle.config.ts --force`.
- **Adding a field/table safely:** Always keep nullable defaults or safe `.default(...)` values for existing rows, update TypeScript types in `src/types/domain.ts`, and never drop `client_mutation_id` or `version` columns on offline-synced tables.
- **Backup & restore:** Use PostgreSQL `pg_dump` / `pg_restore` (or Cloud SQL automated backups) for the database, AND back up the `uploads/` directory so photo/document URLs remain valid.

---

## K. Offline-First and PWA Documentation

**Key files:** `src/lib/offline-db.ts`, `src/lib/sync-engine.ts`, `src/lib/offline-security.ts`, `src/hooks/useSyncStatus.ts`, `src/hooks/useOnlineStatus.ts`, `src/hooks/usePWAInstall.ts`, `src/components/shared/OfflineBanner.tsx`, `src/components/shared/PWAInstallButton.tsx`, `src/components/shared/PWAUpdatePrompt.tsx`, `src/components/portal/OfflineSyncCenter.tsx`, `src/routes/phase11.ts`, `vite.config.ts`.

### How offline mode works
- **IndexedDB (`hope_veterinary_offline_db` v7)** stores mirrors for `customers`, `farms`, `animals`, `appointments`, `consultations`, `prescriptions`, `vaccinations`, `dewormings`, `surgeries`, `products`, `productBatches`, `stockTransactions`, `sales`, `saleItems`, `invoices`, `payments`, `cashMovements`, `expenses`, `farmVisits`, `serviceRequests`, `contactMessages`, plus `authorizedUsers`, `pendingFiles` (binary `Blob`s), `dashboardCache`, user-isolated `customerCache` (`cust:<uid>:...`), `offlineMeta`, `syncQueue`, and `syncHistory`.
- **Queuing mutations:** `queueOfflineMutation()` runs inside a single Dexie transaction writing to the entity mirror (`syncState: 'pending'`), `syncQueue` (with UUID `clientMutationId`, `deviceId`, `ownerUid`, `conflictPolicy`, `baseVersion`), and `syncHistory`.
- **Synchronisation on reconnect:** `useSyncStatus()` watches `navigator.onLine` and calls `flushSyncQueue()`. Items are sorted by `ENTITY_PRIORITY` (parents such as `customers`/`farms`/`animals` before children such as `consultations`/`prescriptions`/`invoices`) and sent to customer, public, or batched staff (`POST /api/sync/push`, max 50 items per request) endpoints, followed by binary file uploads (`POST /api/sync/upload-file`).
- **Duplicate prevention:** Every offline-capable PostgreSQL table has a `UNIQUE client_mutation_id` column. Re-submitted mutation IDs return status `duplicate` instead of creating a second record.
- **Error handling & retries:** Failed items record `retryCount` and `nextRetryAt` with exponential backoff (`10s` up to `300s`). A 30-second heartbeat retries transient failures while online. Users can manually retry or inspect errors inside **Portal -> Offline Sync**.
- **Conflict detection & resolution:**
  - `clinical_no_overwrite`: Signed/completed consultations and outdated `baseVersion` updates return `conflict` (HTTP 409) instead of silently overwriting clinical records.
  - `financial_immutable`: Offline invoices/payments/expenses are idempotent and reversal-only; electronic payments sync as `unverified`. Offline POS sales raise `reconciliation_flag` warnings on stock discrepancies.
  - `appointment_flag`: Conflicting appointment slots return HTTP 409 so users pick another time.
  - Conflicts are resolved manually in `OfflineSyncCenter.tsx` (`discard` local copy or `retry`).
- **Service Worker caching (`vite.config.ts`):** Workbox precaches JS, CSS, HTML, icons, SVGs, images, and fonts (`max 5 MB` per file). Runtime caching uses `CacheFirst` for Google Fonts and `/uploads/*` (30 days), and `StaleWhileRevalidate` for `/api/public/(catalog|blog|testimonials|settings|services)` (7 days). `/api/*` and `/uploads/*` are excluded from SPA `navigateFallback`.
- **Updating the PWA:** `registerType: 'prompt'` prevents disruptive reloads. `PWAUpdatePrompt.tsx` checks hourly and lets users click **Update Now** safely without wiping IndexedDB queues.
- **Testing offline mode:** Open Chrome DevTools -> **Network** -> **Offline**, submit a request/appointment/record, confirm the `OfflineBanner` and queue count in **Offline Sync**, switch back to **Online**, and verify records sync cleanly without duplicates.

> **WARNING:** Do not casually change `hope_veterinary_offline_db` version numbers, `ENTITY_PRIORITY`, `clientMutationId` handling, `conflictPolicy`, clinical immutability rules, or stock ledger writes — doing so risks permanent data loss, duplicate sales, or corrupted clinical records.

---

## L. Adding New Features (Step-by-Step)

1. **Database:** Add tables/columns in `src/db/schema.ts` (include `clientMutationId` if offline-capable and `version` if mutable). Push via `npx drizzle-kit push --config=src/db/drizzle.config.ts --force`.
2. **Types:** Add shared interfaces in `src/types/domain.ts`.
3. **Permissions:** Add new permission key(s) to `PERMISSION_CATALOG` in `src/config/rbac.ts` (and default roles if appropriate).
4. **Backend routes:** Create/extend a router in `src/routes/`, validate inputs with Zod, protect with `requireAuth` + `requirePermission(...)`, and mount it in `server.ts` if creating a new router file.
5. **Offline support (if needed):** Add a new incremented `.version(N)` block in `src/lib/offline-db.ts`, wire it into `SyncEntityType`/`ENTITY_PRIORITY`/`flushSyncQueue()` in `src/lib/sync-engine.ts`, and handle it in `POST /api/sync/push` (`server.ts` / `src/routes/phase11.ts`).
6. **UI components & pages:** Build reusable components in `src/components/portal/`, `src/components/customer/`, or `src/components/public/` using `Button`/`Input`/`Select`/`Label` from `src/components/ui/`.
7. **Navigation:** Register the new tab/route in `PortalShell.tsx`, `CustomerPortalShell.tsx`, or `App.tsx`.
8. **Validation & error handling:** Use inline validation messages and `try/catch` around `authFetch()`; never use `window.alert`.
9. **Test:** Run `npm run lint`, `npm run build`, test both online and offline flows, and verify unauthorized roles receive HTTP 403.
10. **Document:** Add JSDoc headers to new files and update `README.md`, `CUSTOMISATION_GUIDE.md`, and `DATABASE_DOCUMENTATION.md`.

---

## M. Troubleshooting

| Problem | What to check |
| :--- | :--- |
| Server fails to start | Check `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` in `.env`, and ensure PostgreSQL is running. |
| `drizzle-kit push` throws env error | Ensure `SQL_ADMIN_USER` and `SQL_ADMIN_PASSWORD` are set (`src/db/drizzle.config.ts` requires them). |
| `401 Unauthorized` or `SESSION_REVOKED` | Check Firebase sign-in state, verify `firebase-applet-config.json` matches the project, or sign out and sign back in to establish a fresh session handshake. |
| `403 Forbidden` on portal actions | Check the user's assigned role/permissions in **Portal -> Employees & Roles**, and verify `users.is_active` is `true` and the device is not blocked. |
| Images not loading | Verify static photos exist in `src/assets/images/` (and `dist/src/assets/images/` after build). For uploaded photos, confirm `uploads/` directory is persistent and readable. `SafeImage` displays a placeholder on load error. |
| PWA Install button not visible | PWAs require HTTPS (or `localhost`). On iOS Safari, manual Add to Home Screen instructions appear. Once installed, the button hides automatically. |
| Offline items not syncing | Open **Portal -> Offline Sync**, check if the browser is online, inspect `lastError` / `conflict` state, verify authentication hasn't expired offline, or click **Sync Now**. |
| Duplicate transactions suspicion | Check `sync_logs` for `duplicate` status and confirm requests send a persistent `clientMutationId`. |
| Google Maps quota banner | `src/main.tsx` catches quota/auth errors and fires `gmp-quota-exceeded`. Check Maps API quota or billing in your Google Cloud project; `LocationMap` falls back to address/directions. |
| Build or TypeScript errors | Run `npm run lint` (`tsc --noEmit`) and `npm run build` to inspect exact errors. |

---

## N. Security and Maintenance

- **Secrets protection:** Never commit `.env` or hardcode database passwords, API keys, or private credentials in source files. Note that `firebase-applet-config.json` contains public Web SDK identifiers only; backend token verification uses Google public certs via `projectId`.
- **No Supabase service-role key:** This project uses PostgreSQL (`SQL_USER` / `SQL_ADMIN_USER`) + Firebase Admin. Never expose `SQL_PASSWORD` or `SQL_ADMIN_*` to frontend code or `VITE_*` variables.
- **Authorization maintenance:** Keep `requireAuth` and `requirePermission(...)` on every non-public Express route, and keep `resolveOwnCustomer(req.appUser)` exclusive to `customers.user_id` on `/api/customer/*`.
- **Audit trails:** Preserve reversal-only financial entries, non-destructive prescription amendments, `staff_activity_logs`, `sync_logs`, and `stock_transactions`.
- **Backups:** Schedule automated backups for both PostgreSQL and the `uploads/` folder.
- **Updates & Git:** Keep changes on reviewed branches, run `npm run lint && npm run build` before deploying, keep dependencies patched (`npm outdated`), and update documentation when behavior changes.

---

## O. Deployment Guide

See also `DEPLOYMENT_GUIDE.md`.

1. **Environment variables:** Configure `NODE_ENV=production`, `PORT=3000` (or platform port), `APP_URL`, `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME` in your host's secret manager. Keep `SQL_ADMIN_*` out of production runtime if migrations run separately.
2. **Database migration:** Run `npx drizzle-kit push --config=src/db/drizzle.config.ts --force` against the production PostgreSQL database before starting the new release.
3. **Production build:** Run `npm run build`. This outputs the SPA to `dist/` and copies `src/assets/` into `dist/src/assets/`.
4. **Start command:** Run `npm run start` (`tsx server.ts`). Ensure `uploads/` is mounted on persistent storage so uploaded photos survive container restarts.
5. **Firebase configuration:** Add your production domain to **Authorized domains** in Firebase Console -> Authentication -> Settings so Google Sign-In popups work.
6. **Domain & HTTPS:** Serve behind HTTPS. Service Workers, PWA install prompts, and Web Crypto PBKDF2 PIN locking require a secure context (`https://`).
7. **Post-deployment checks:** Confirm `/api/health` returns `{"status":"ok"}`, verify `/robots.txt` and `/sitemap.xml` use your production domain, test login (staff & customer), verify PWA installation/offline reload, and test submitting an appointment/request online and offline.
