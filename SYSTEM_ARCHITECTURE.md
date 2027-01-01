# System Architecture — Hope Veterinary Services

## Stack Overview
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide icons, React Hook Form + Zod, Recharts, `qrcode`, `@vis.gl/react-google-maps`.
- **Backend:** Express 4 (`server.ts`, executed via `tsx`) serving `/api/*`, `/uploads`, `/robots.txt`, and `/sitemap.xml`, and hosting Vite middleware in dev or static `dist/` in production.
- **Database:** Cloud SQL for PostgreSQL (`public` schema) via `pg.Pool` (`src/db/index.ts`) and Drizzle ORM (`src/db/schema.ts`, 6 enums & 48 tables).
- **Authentication:** Firebase Authentication (Google Sign-In popup & Email/Password on client via `src/lib/firebase.ts`; ID token verified server-side via `firebase-admin` in `src/lib/firebase-admin.ts`).
- **File Storage:** Local server disk (`uploads/` directory mounted at `/uploads`).
- **Offline-First & PWA:** `vite-plugin-pwa` (Workbox service worker, `registerType: 'prompt'`) + Dexie.js over IndexedDB (`hope_veterinary_offline_db` v7).

> **Adaptation Note (Supabase → Cloud SQL PostgreSQL + Firebase Auth)**
> Although earlier concept specs referenced Supabase, this runtime uses **Cloud SQL for PostgreSQL** paired with **Firebase Authentication** and an **Express API**. There are no Supabase SDKs, Edge Functions, Storage buckets, or RLS SQL policies in this codebase.

---

## High-Level Architecture Diagram

```mermaid
flowchart TB
  subgraph Client["Browser / Installed PWA (React 19 + Vite)"]
    UI["Public Site | Staff Portal (/portal) | Customer Portal (/customer)"]
    AuthCtx["AuthContext (Firebase SDK + Offline Fallback)"]
    SyncHook["useSyncStatus & useOnlineStatus"]
    SW["Workbox Service Worker (Precache + Runtime Cache)"]
    IDB[("IndexedDB / Dexie\nhope_veterinary_offline_db v7\n(Mirrors, syncQueue, pendingFiles)")]
  end

  subgraph Backend["Node.js / Express Server (server.ts)"]
    Middleware["requireAuth + Device/Session Tracker\nrequireRole / requirePermission"]
    Routers["Route Modules\nphase4..phase11 + portfolio"]
    SyncAPI["POST /api/sync/push\nGET /api/sync/pull\nPOST /api/sync/upload-file"]
    Uploads[("Local Disk\nuploads/")]
  end

  subgraph Cloud["External Services"]
    FBAuth["Firebase Authentication\n(Google & Email/Password)"]
    PG[("PostgreSQL (Cloud SQL)\n48 Tables, 6 Enums")]
    GMaps["Google Maps Platform"]
  end

  UI --> AuthCtx
  UI --> SyncHook
  UI --> SW
  UI --> GMaps
  AuthCtx --> FBAuth
  AuthCtx -->|"Bearer ID Token + X-Device-Id"| Middleware
  SyncHook <--> IDB
  SyncHook -->|"Flush Queue / Pull Snapshot"| SyncAPI
  UI -->|"REST /api/*"| Middleware
  Middleware --> FBAuth
  Middleware --> Routers
  Middleware --> SyncAPI
  Routers --> PG
  SyncAPI --> PG
  Routers --> Uploads
  SyncAPI --> Uploads
```

---

## Three-Environment Application Shell (`src/App.tsx`)
1. **Public Website (`src/components/public/`):** Marketing, services, Mukisa Isa portfolio, public shop, blog, live appointment booking, urgent on-call dispatch, and contact form.
2. **Staff & Operations Portal (`src/components/portal/PortalShell.tsx`):** Permission-gated navigation across dashboard, clinic records, pharmacy/batches, POS, suppliers, finance, cash registers, farms, CMS, staff/RBAC, device/session security, and Offline Sync Center.
3. **Customer Portal (`src/components/customer/CustomerPortalShell.tsx`):** Self-service workspace strictly scoped by `customers.user_id = users.id` (`src/routes/phase10.ts`), never matched by unverified email/phone.

---

## Authentication, Sessions & RBAC Flow
1. User signs in via Firebase Auth (`signInWithGoogle`, `signInWithEmail`, or `registerWithEmail` in `src/lib/firebase.ts`).
2. `authFetch()` attaches `Authorization: Bearer <ID Token>` and `X-Device-Id`.
3. `requireAuth` (`src/middleware/auth.ts`):
   - Verifies token signature via `adminAuth.verifyIdToken(token)`.
   - Calls `getOrCreateUser()` (`src/db/users.ts`) to sync with PostgreSQL `users` (claiming `pending:<email>` pre-registered staff invites, or granting `admin` only to `ADMIN_BOOTSTRAP_EMAIL`).
   - Rejects deactivated users (`is_active = false`) and blocked devices (`user_devices.is_blocked = true`).
   - Rejects remotely revoked sessions (`code: 'SESSION_REVOKED'`), triggering local sensitive cache wipe while preserving unsynced offline queues.
   - Resolves dynamic permissions from `rbac_roles` (`role_slug`) and attaches `req.appUser`.
4. Offline fallback: `AuthContext` caches the last verified profile in `offlineDb.authorizedUsers` with an expiry window (`DEFAULT_SESSION_LIFETIME_HOURS = 12`). Inactivity triggers `SessionLockOverlay` (`DEFAULT_AUTO_LOCK_MINUTES = 15`) with optional PBKDF2-SHA256 Quick-Unlock PIN (`src/lib/offline-security.ts`).

---

## Offline-First Synchronisation Lifecycle

```mermaid
sequenceDiagram
  participant User as Staff / Customer
  participant App as React Form / POS
  participant IDB as Dexie (IndexedDB)
  participant Engine as sync-engine.ts
  participant API as Express (/api/sync/*)
  participant DB as PostgreSQL

  User->>App: Save record while offline
  App->>IDB: queueOfflineMutation() (atomic tx)
  Note over IDB: Writes mirror (pending),\nsyncQueue (UUID), syncHistory
  Engine-->>Engine: Browser fires 'online' event
  Engine->>IDB: Load ready items ordered by ENTITY_PRIORITY
  Engine->>API: POST /api/sync/push (batches <= 50)
  API->>DB: Check UNIQUE client_mutation_id & baseVersion
  DB-->>API: applied / duplicate / conflict / error
  API->>DB: Record outcome in sync_logs
  API-->>Engine: Per-mutation results + serverId
  Engine->>IDB: Update mirror (synced/conflict), queue & history
  Engine->>API: POST /api/sync/upload-file (pendingFiles Blobs)
```

### Conflict Policies (`src/lib/sync-engine.ts`)
- `clinical_no_overwrite`: Signed/completed consultations and stale `baseVersion` edits return `conflict` (HTTP 409) instead of silently overwriting clinical history.
- `financial_immutable`: Invoices, POS sales, payments, expenses, and cash movements are idempotent via `clientMutationId` and reversal-only. Electronic payments default to `verification_status = 'unverified'`. Offline POS sales raise `reconciliation_flag` warnings when stock differs.
- `inventory_ledger`: Stock mutations append immutable rows to `stock_transactions`.
- `appointment_flag`: Double-booked time slots return HTTP 409 so users pick a different slot.

---

## PWA Caching Strategy (`vite.config.ts`)
- **Precache:** All built JS, CSS, HTML, ICO, PNG, SVG, JPG, WOFF, WOFF2 assets (up to 5 MB per file).
- **Runtime Cache (`CacheFirst`):** Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`, 1 year) and `/uploads/*` media (30 days, max 120 entries).
- **Runtime Cache (`StaleWhileRevalidate`):** `/api/public/(catalog|blog|testimonials|settings|services)` (7 days, max 40 entries).
- **SPA Fallback Denylist:** `/api/`, `/uploads/`, `/sitemap.xml`, `/robots.txt` bypass `navigateFallback: '/index.html'`.
- **Update Strategy:** `registerType: 'prompt'` lets users apply updates via `PWAUpdatePrompt.tsx` without losing queued offline records.

---

## Security Boundaries
- Database credentials (`SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) remain strictly server-side.
- `SQL_ADMIN_*` credentials are restricted to `src/db/drizzle.config.ts` schema pushes.
- Uploaded files are restricted by MIME type and size limits, and URLs are sanitized by `sanitizeOptionalUrl()` / `safeImageUrl()` to block `javascript:`/`data:` injection.
- Public photo uploads (`POST /api/public/uploads/request-photo`) apply an in-memory rate limit (10 requests per IP per 15 minutes).
