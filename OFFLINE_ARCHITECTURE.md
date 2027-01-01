# Hope Veterinary Services — Offline-First Architecture & Verification Report

## 1. Architecture Overview (Preserved Stack)

The original brief referenced Supabase as an example central platform while explicitly instructing to **preserve the existing backend architecture rather than introducing duplicate technologies**. Hope Veterinary Services runs on:

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Central Database** | **Cloud SQL (PostgreSQL)** via **Drizzle ORM** (`src/db/schema.ts`) | Source of truth, transactional stock ledger, RBAC, audit logs, idempotency via `clientMutationId` (21 columns across operational tables) |
| **Authentication** | **Firebase Authentication** | Identity provider; offline fallback strictly bound to `auth.currentUser.uid` |
| **Backend API** | **Express** (`server.ts`, `src/routes/phase11.ts`, etc.) | Health probe (`GET /api/health`), sync push (`POST /api/sync/push`), RBAC-filtered snapshot pull (`GET /api/sync/pull`), conflict detection |
| **Local Operational DB** | **IndexedDB** via **Dexie.js** (`hope_veterinary_offline_db`, **v8**) | Persistent device-local mirror, UUID mutation queue, binary file queue, sync history, customer/staff isolated caches |
| **Application Shell & Cache** | **PWA Service Worker** (`vite-plugin-pwa` + Workbox) | Precaches SPA shell & assets (`dist/sw.js`, `dist/manifest.webmanifest`), runtime caching for fonts/public CMS/uploads, `navigateFallback: '/index.html'` |
| **Sync Engine** | `src/lib/sync-engine.ts` + `src/hooks/useSyncStatus.ts` | Dependency-ordered queue flushing, idempotency, server reachability probe, controlled backoff, permanent error pausing, auto-pull, retention pruning |
| **Offline Security** | `src/lib/offline-security.ts` + `src/contexts/AuthContext.tsx` | PBKDF2-SHA256 Quick-Unlock PIN, inactivity auto-lock, 12h offline session expiry, logout cache hygiene, zero plaintext passwords or exposed service-role keys |

> **Why no Supabase?** Adding Supabase alongside Cloud SQL PostgreSQL and Firebase Auth would duplicate databases and auth systems, violating the requirement to adapt to the existing codebase. All offline-first guarantees are implemented natively on the existing stack.

---

## 2. Local Database Design (IndexedDB / Dexie v8)

Database name: **`hope_veterinary_offline_db`** (`src/lib/offline-db.ts`, versions 1 through 8 maintained for clean in-place upgrades).

### Core Metadata & Security Stores
- `authorizedUsers` (`&uid, email, roleSlug, cachedAt`) — Cached profile & permissions scoped per Firebase UID with `sessionExpiresAt` (12h) and `deviceId`.
- `syncQueue` (`++id, &clientMutationId, ownerUid, entityType, status, nextRetryAt, createdAt`) — Outgoing mutation queue with `operation`, `baseVersion`, `dependsOn`, `conflictPolicy`, `retryCount`, `errorKind` (`transient` | `permanent`), `lastAttemptAt`, `lastError`, `serverAcknowledgement` (`serverId`, `reference`, `acknowledgedAt`), and timestamps.
- `syncHistory` (`++id, clientMutationId, entityType, status, timestamp`) — Local audit trail of queued, applied, duplicate, conflicted, errored, and resolved events.
- `pendingFiles` (`&fileId, ownerUid, entityType, entityMutationId, status, createdAt`) — Offline binary blobs queued for upload once parent records sync.
- `offlineMeta` (`&key, updatedAt`) — Device/sync timestamps, PIN hash/salt metadata, lock settings.
- `dashboardCache` / `customerCache` (`&key, cachedAt`) — Role- and user-scoped cached summaries and portal views.

### Operational Entity Mirror Stores
All entity stores include stable UUID **`clientMutationId`**, optional **`serverId`**, **`syncState`** (`synced` | `pending` | `conflict`), **`version`**, and **`updatedAt`**:
- **Client & Patient:** `customers`, `farms`, `animals`, `customerRegistrations`
- **Clinical:** `consultations`, `prescriptions`, `vaccinations`, `dewormings`, `surgeries`, `farmVisits`
- **Scheduling & Requests:** `appointments`, `serviceRequests`, `contactMessages`
- **Shop, Pharmacy & Inventory:** `products`, `productBatches`, `stockTransactions`, `sales`, `saleItems`
- **Finance:** `invoices`, `payments`, `cashMovements`, `expenses`

---

## 3. Service Worker & PWA Caching

Configured in `vite.config.ts` via `vite-plugin-pwa` (Workbox):
- **Manifest & Icons:** `dist/manifest.webmanifest` (1.2K), `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png`.
- **Service Worker:** `dist/sw.js` (3.9K) using `registerType: 'prompt'` so updates never disrupt active offline clinical forms.
- **Navigation Fallback:** `navigateFallback: '/index.html'` with `navigateFallbackDenylist` excluding `/api/` and `/uploads/` so API requests are never replaced by HTML.
- **Runtime Caching:** Fonts, public CMS content, and `/uploads/*` assets. Authenticated operational data lives in IndexedDB (never blindly cached in the HTTP cache).

---

## 4. Synchronisation Engine Lifecycle

Implemented in `src/lib/sync-engine.ts` and orchestrated by `src/hooks/useSyncStatus.ts`:

1. **Connectivity Detection:** Listens for browser `online`/`offline` events plus a 30s retry heartbeat (only when **transient** failures exist).
2. **Server Reachability Check:** Calls `checkServerReachable()` probing `GET /api/health` (5s timeout via `AbortController`) before attempting to flush.
3. **Authentication & Device Identity:** Sends authenticated bearer credentials and persistent anonymous `X-Device-Id` header so the backend enforces RBAC and device trust rules.
4. **Dependency Ordering & Barrier:** Sorts pending mutations by `ENTITY_PRIORITY` (parents before children). Child mutations referencing `dependsOn` are blocked whenever the parent is missing from the batch or in `error`/`conflict` state.
5. **Idempotency & Deduplication:** Every mutation carries a stable UUID `clientMutationId`. Server handlers deduplicate across 21 `clientMutationId` columns and return `duplicate` acknowledgements without creating repeat records or payments.
6. **Batch Push to `/api/sync/push`:** Handles **21** entity/operation handlers on `server.ts`:
   - `service_requests` (create)
   - `customers` (create, update)
   - `animals` (create, update)
   - `farms` (create)
   - `farm_visits` (create)
   - `appointments` (create)
   - `consultations` (create, update)
   - `prescriptions` (create, update)
   - `vaccinations` (create)
   - `dewormings` (create)
   - `surgeries` (create)
   - `stock_transactions` (create)
   - `invoices` (create)
   - `payments` (create)
   - `supplier_payments` (create)
   - `cash_movements` (create)
   - `expenses` (create)
7. **Error Classification & Controlled Backoff:**
   - **Transient errors** (network failure, timeout, HTTP `408`/`429`/`5xx`) retry with exponential backoff starting at **10s**, capped at **5 minutes (300s)**, up to **`MAX_TRANSIENT_RETRIES = 6`**.
   - **Permanent errors** (HTTP `400`/`401`/`403`/`404`/`422`, validation/permission/unauthorized/forbidden/not-found failures) are tagged `errorKind: 'permanent'`, `nextRetryAt` is cleared, and automatic retries stop immediately until staff review or fix them in `OfflineSyncCenter`.
8. **Server Acknowledgements & Post-Push Pull:** Updates local records with `serverId`, `syncState: 'synced'`, and `serverAcknowledgement`. After any successful staff push (`applied > 0 || duplicates > 0 || filesUploaded > 0`), automatically runs `pullPermittedOfflineSnapshot()` (`GET /api/sync/pull`) to pull RBAC-filtered server updates.
9. **Retention Pruning:** Runs `pruneOldOfflineRecords({ syncedQueueDays = 7, historyDays = 30 })` to remove old synced queue rows and sync history while never touching `pending`, `error`, or `conflict` items.

---

## 5. Conflict Management Matrix

| Domain | Policy | Behaviour on Reconnect |
| :--- | :--- | :--- |
| **Clinical records** (`consultations`, `prescriptions`, `vaccinations`, `dewormings`, `surgeries`) | `clinical_no_overwrite` | Never silently overwritten; concurrent modifications are flagged as `conflict` for authorised veterinarian review. |
| **Financial records** (`invoices`, `sales`, `payments`, `expenses`, `supplier_payments`, `cash_movements`) | `financial_immutable` | Immutable & deduplicated by `clientMutationId`; silent deletion is blocked in favour of auditable reversal transactions. |
| **Inventory & shop** (`stock_transactions`) | `inventory_ledger` | Transaction-safe stock movement ledger with reason, quantity, timestamp, and user; avoids concurrent overwrite drift. |
| **Appointments** (`appointments`) | `appointment_flag` | Potential slot collisions are flagged for receptionist/staff review rather than dropping bookings. |
| **Customers** (`customers` `update`) | Optimistic version check | Server compares `baseVersion` against `current.version`, rejects stale updates as `conflict` with audit log entry in `syncLogs`, and increments `version` on accepted writes. |

Manual resolution tools (retry, keep local/discard, inspect payload & server response) live in **Offline & Sync Center** (`OfflineSyncCenter.tsx`).

---

## 6. Offline Security Safeguards

- **No Plaintext Passwords or Secrets:** `queueOfflineMutation()` strips `password`, `confirmPassword`, `passcode`, and `token` before persisting payloads to IndexedDB. No private backend secrets are exposed in `VITE_` client environment variables.
- **UID-Bound Offline Authentication:** Cached staff profiles are strictly bound to the active Firebase UID (`auth.currentUser.uid`). Unauthorised users cannot access another user's cached clinical data.
- **Quick-Unlock PIN & Auto-Lock:** Optional 4–8 digit PIN hashed with salted **PBKDF2-SHA256** (100,000 iterations) and constant-time comparison, plus configurable inactivity auto-lock (default 15 minutes) and **12-hour offline session expiry**.
- **Logout & Remote Revocation Hygiene:** Signing out or receiving `SESSION_REVOKED` triggers `clearSensitiveOfflineCache()`, wiping synced customer, clinical, pharmacy, financial, registration, and auth caches while **preserving unsynced pending queue items** (`preservePendingQueue: true`) so offline field work is never silently lost.
- **Backend RBAC Re-Enforcement:** Every `/api/sync/push` mutation and `/api/sync/pull` snapshot enforces server-side permissions on reconnect, blocking tampered or unauthorised client writes.
- **Local Data Retention:** `pruneOldOfflineRecords()` cleans synced queue entries after 7 days and history logs after 30 days.

---

## 7. Connection Status Indicator

Both dashboards display a persistent connection & sync status control:
- **Staff Portal (`PortalShell.tsx`):** Clickable header pill showing **Offline** / **Offline · N pending** / **Synchronising…** / **Sync failed (N)** / **Pending (N)** / **Sync complete** / **Online**, navigating straight to `OfflineSyncCenter`.
- **Customer Portal (`CustomerPortalShell.tsx`):** Header badge showing **Offline** / **Offline · N waiting** / **Synchronising…** / **Sync failed (N)** / **Waiting (N)** / **Synced** / **Online**.
- **Sync Details Screen (`OfflineSyncCenter.tsx`):** Lists pending, synced, transient-error (auto-retry), permanent-error (paused / needs review), and conflicted operations with retry/resolve controls and a built-in **Run Verification** self-check button.

---

## 8. Feature Support Report

### A. Staff Operational Features

| # | Feature | Offline Status | Notes |
| :---: | :--- | :--- | :--- |
| 1 | Customer record creation & permitted updates | **Fully Supported** | Queued via `customers` (`create` / `update` with `baseVersion` conflict check); synced state visible in `CustomersModule`. |
| 2 | Animal registration | **Fully Supported** | Created offline in `animals` table with UUID and dependency link to customer/farm. |
| 3 | Animal profile viewing | **Partially Supported** | Core profile, QR code, customer, farm, consultations, prescriptions, vaccinations, dewormings, and surgeries load offline from IndexedDB. `labOrders`, `hospitalisations`, `attachments`, and `followUpVisits` require internet. |
| 4 | Clinical consultations | **Fully Supported** | Create & update queued with `clinical_no_overwrite`. |
| 5 | Clinical notes | **Fully Supported** | Stored as part of consultation records and queued offline. |
| 6 | Diagnoses & treatment records | **Fully Supported** | Stored within consultations/surgeries and synced via `clientMutationId`. |
| 7 | Prescriptions | **Fully Supported** | Create & update queued offline with `clinical_no_overwrite`. Dispensing authorisation/batch-edit controls in `PharmacyCatalogBatches` remain server-dependent (see below). |
| 8 | Vaccination records | **Fully Supported** | Queued via `vaccinations` (`create`). |
| 9 | Deworming records | **Fully Supported** | Queued via `dewormings` (`create`). |
| 10 | Appointment creation & updates | **Partially Supported** | Offline creation queued with `appointment_flag`; full conflict resolution and server-side updates require connectivity. |
| 11 | On-call request recording | **Fully Supported** | Queued via `service_requests` (`create`). |
| 12 | Product sales (POS) | **Fully Supported** | Local sales & line items saved in `sales`/`saleItems` with offline receipts and stock movement queueing. |
| 13 | Stock movement recording | **Fully Supported** | `InventoryLedgerManager` reads `offlineDb.products` + `stockTransactions` and queues ledger movements offline. |
| 14 | Invoice creation | **Fully Supported** | Queued via `invoices` (`create`) with `financial_immutable` deduplication. |
| 15 | Cash payment recording | **Fully Supported** | Queued via `payments` (`create`) and `cash_movements` (`create`). Electronic provider verification remains **Online-Only**. |
| 16 | Expense recording | **Fully Supported** | `ExpensesModule` and `FinanceExpensesManager` read local `expenses` and queue new entries offline. |
| 17 | Receipt generation | **Fully Supported** | Generated client-side from local invoice/payment/sale data with offline-pending labelling until acknowledged. |
| 18 | Relevant report viewing | **Partially Supported** | Executive KPIs, finance summary, inventory valuation (cost/retail/low-stock), and open cash register movements compute from IndexedDB offline; full server register history, closing reconciliation, and historical P&L exports require internet. |

### B. Customer Offline Experience

| # | Feature | Offline Status | Notes |
| :---: | :--- | :--- | :--- |
| 1 | Open previously installed application | **Fully Supported** | Precached SPA shell (`dist/sw.js` + `dist/manifest.webmanifest`). |
| 2 | View previously synchronised information | **Fully Supported** | User-isolated `customerCache` in IndexedDB. |
| 3 | Prepare appointment requests | **Fully Supported** | Queued locally and clearly labelled as waiting to be submitted (not confirmed until server acknowledgement). |
| 4 | Prepare on-call service requests | **Fully Supported** | Queued locally with explicit pending submission badge. |
| 5 | Save registration forms | **Fully Supported** | Stored in `customerRegistrations` and wiped cleanly on sign-out once synced. |
| 6 | View previously downloaded documents | **Partially Supported** | Available only if previously cached/downloaded on the device; new document fetches require internet. |

### C. Other / Administrative Modules

| Module | Offline Status | Notes |
| :--- | :--- | :--- |
| Electronic payment provider verification (e.g., mobile money/card gateway) | **Online-Only** | Never marked successful offline; requires provider webhook/verification or authorised staff check. |
| `PharmacyCatalogBatches` batch editing & formal dispensing authorisation | **Online-Only** | Requires live server stock/batch lock and authorisation state. |
| `LaboratoryModule` (lab orders & results) | **Online-Only** | Not cached in Dexie v8. |
| `SuppliersModule` & PO management | **Online-Only** | Supplier payments can queue via sync push, but full supplier catalog/PO editing requires internet. |
| `CatalogCmsManager`, `EmployeesRbacManager`, `CustomerApprovalsManager` | **Online-Only** | Admin governance requires live server authority. |
| Cash register closing reconciliation & server register history | **Online-Only** | Offline view shows reconstructed open movements only. |

---

## 9. Verification Status of the 12 Requested Test Scenarios

### Completed Automated / Static Verification
- **TypeScript check (`lint_applet` / `tsc --noEmit`):** Passed with **0 errors**.
- **Production build (`compile_applet` / Vite + Workbox):** Passed. Verified artifacts: `dist/sw.js` (3.9K), `dist/manifest.webmanifest` (1.2K), `dist/pwa-192x192.png`, `dist/pwa-512x512.png`, `dist/pwa-maskable-512x512.png`, `dist/apple-touch-icon.png`.
- **Idempotency schema audit:** Confirmed **21** `clientMutationId` columns in `src/db/schema.ts` and **21** mutation handlers in `server.ts` `/api/sync/push`.
- **Secret exposure check:** Confirmed no private secrets exposed in `VITE_` client environment variables.

### Live Interactive & Multi-Device Scenario Matrix

Because no headless multi-device browser E2E test harness was run against a live Cloud SQL instance in this environment, the table below **honestly distinguishes** code/build verification from live interactive QA that **must still be executed** before declaring full production sign-off:

| # | Scenario | Code & Build Verification | Live Browser / Multi-Device QA |
| :---: | :--- | :--- | :--- |
| 1 | Register an animal without internet | Verified (`animals` store, `queueOfflineMutation`, server handler) | **Pending live QA** |
| 2 | Create a consultation without internet | Verified (`consultations` store, `clinical_no_overwrite`, server handler) | **Pending live QA** |
| 3 | Record a vaccination without internet | Verified (`vaccinations` store, server handler) | **Pending live QA** |
| 4 | Create an invoice without internet | Verified (`invoices` store, `financial_immutable`, server handler) | **Pending live QA** |
| 5 | Record a cash payment without internet | Verified (`payments` + `cash_movements` stores, server handlers) | **Pending live QA** |
| 6 | Sell a shop product without internet | Verified (`sales`, `saleItems`, `stockTransactions`, server handler) | **Pending live QA** |
| 7 | Close and reopen the app while offline | Verified (`dist/sw.js` Workbox precache + `navigateFallback: '/index.html'` + persistent IndexedDB v8) | **Pending live QA** |
| 8 | Restore internet connection | Verified (`online` listener + `checkServerReachable()` health probe) | **Pending live QA** |
| 9 | Verify every pending record synchronises | Verified (`flushSyncQueue` dependency ordering, parent-child barrier, auto-pull) | **Pending live QA** |
| 10 | Verify no duplicate records or payments | Verified (21 `clientMutationId` schema columns + deduplication returning `duplicate`) | **Pending live QA** |
| 11 | Two devices making changes to related records | Verified (optimistic `baseVersion` conflict on `customers`, `clinical_no_overwrite`, `appointment_flag`, ledger stock movements) | **Pending live two-device QA** |
| 12 | Synchronisation failures and recovery | Verified (transient vs permanent classification, 10s–5m backoff capped at 6 retries, manual retry & conflict UI in `OfflineSyncCenter`) | **Pending live QA** |

> **Recommended Next Step for Live QA:** Open the deployed app as an authenticated staff member, navigate to **Offline & Sync Center** → **Run Verification** for the built-in device self-check, then run scenarios 1–12 using browser DevTools Network **Offline** throttling across two separate browser profiles/devices to confirm end-to-end Cloud SQL reconciliation.
