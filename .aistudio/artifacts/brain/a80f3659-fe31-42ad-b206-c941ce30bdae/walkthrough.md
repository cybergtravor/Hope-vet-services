# Security Summary

**Reviewed Files**: 60+ backend/frontend source files (`server.ts`, `src/middleware/`, `src/db/`, `src/routes/`, `src/lib/`, `src/contexts/`, `src/components/`)
**Issues Resolved**: 10

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unverified Email Account Claim | `src/middleware/auth.ts`, `src/db/users.ts` | 100, 159 | Pre-registered staff invites (`pending:<email>`) and bootstrap admin assignment did not check whether Firebase verified ownership of the email address. | High | Fixed | Passed `email_verified` from the verified token and required it before claiming `pending:` invitations or assigning bootstrap admin access. |
| Role & Staff Privilege Escalation | `src/routes/phase6.ts` | 1104, 1158, 1296, 1342, 1423 | A non-admin user holding `employees.manage` or `roles.manage` could assign the `admin` role, modify/deactivate existing admins, or grant permissions they did not hold. | High | Fixed | Restricted assigning, modifying, or deactivating `admin` accounts to administrators only, and blocked non-admins from granting permissions outside their own role. |
| Missing File Signature Checks | `src/lib/upload-security.ts`, `src/routes/phase4.ts`, `phase7.ts`, `phase10.ts`, `phase11.ts`, `portfolio.ts` | Upload handlers | Uploads relied only on the declared MIME prefix in the data URL without checking the file's actual binary header bytes. | Medium | Fixed | Added a shared magic-byte signature validator verifying genuine JPEG, PNG, WebP, and PDF headers before writing files to disk. |
| Overbroad Clinical & Offline Upload Access | `src/routes/phase7.ts`, `src/routes/phase11.ts` | 354, 693 | Any staff member (regardless of role) could upload clinical files or link files to patient records and appointments. | Medium | Fixed | Added entity-specific permission checks (`patients.manage`, `consultations.manage`, `vaccinations.manage`, `laboratory.manage`, or `appointments.manage`). |
| Overbroad Reference & Sync Log Reads | `src/routes/phase7.ts`, `server.ts` | 435, 2281 | `GET /api/clinic/options` returned customer contact details and farms to all staff, and `GET /api/sync/history` had no permission gate. | Medium | Fixed | Scoped `customers`, `farms`, and `products` in `/api/clinic/options` to matching view permissions and gated `/api/sync/history` behind `settings.view`, `devices.manage`, or `dashboard.view`. |
| Uploaded File Serving & Sitemap Headers | `server.ts` | 199, 221 | `/uploads` lacked `nosniff` and PDF attachment headers, and `/sitemap.xml` interpolated `host` without XML escaping. | Medium | Fixed | Added `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment` for PDFs, safe host sanitization, and XML escaping. |
| Offline Deactivated-Account Fallback | `src/contexts/AuthContext.tsx` | 176 | If a user's offline authorization record was missing or deactivated, fallback read `dashboardCache` without checking active status, lock state, or session expiry. | Medium | Fixed | Blocked deactivated users on offline fallback and enforced session-expiry and lock checks for fallback profiles. |
| Missing PIN Brute-Force Cooldown & Customer Lock Overlay | `src/components/shared/SessionLockOverlay.tsx`, `src/components/customer/CustomerPortalShell.tsx` | 35, 1415 | Unlimited quick-unlock PIN retries were allowed without pause, and the customer portal did not display the lock overlay when inactive. | Low | Fixed | Added a 30-second pause after 5 consecutive wrong PIN attempts and rendered `SessionLockOverlay` in `CustomerPortalShell`. |
| Malformed URL & Cached JSON Crash Risks | `src/App.tsx`, `src/components/notifications/NotificationCenter.tsx`, `src/main.tsx` | 165, 259, 15 | Malformed URL slugs threw uncaught `URIError`, corrupted notification cache rows threw `JSON.parse` errors, and no root error boundary existed. | Low | Fixed | Wrapped URL decoding and cache parsing safely and added a root React error boundary. |
| Private Uploads Served Publicly | `server.ts` | 199 | Clinical attachments and customer animal photos share the unauthenticated `/uploads` static directory with public blog/portfolio images. | High | Needs Follow-Up | Separate private clinical/customer files into an authenticated download route or private object storage bucket before admitting real patients. |
| Build-Tool Dependency Advisories | `package.json`, `bun.lock` | — | `bun audit` reported 5 moderate and 1 low advisories in dev/build dependencies (`esbuild`, `glob`, `minimatch` via `vite-plugin-pwa`, `drizzle-kit`, `tsx`). | Low | Needs Follow-Up | Upgrade `vite-plugin-pwa`, `drizzle-kit`, `tsx`, and `esbuild` when upstream patched versions are released. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Credentials | `server.ts`, `src/db/index.ts`, `src/middleware/auth.ts` | No hardcoded private API keys or credentials found; database passwords and admin auth rely on server environment configuration. |
| Database Queries | `server.ts`, `src/routes/*.ts` | All queries use Drizzle ORM parameterized builders; zero raw SQL string concatenation found. |
| Safe Rendering | `src/components/**/*.tsx` | Zero `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval`, or `window.alert`/`window.open` usages found. |
| Customer Account Isolation | `src/routes/phase10.ts` | Every customer endpoint resolves ownership strictly from `customers.user_id = users.id` and enforces `approvalStatus === 'approved'`. |
| Offline Financial & Clinical Rules | `server.ts`, `src/lib/sync-engine.ts` | Idempotent `clientMutationId` checks, immutable financial records (reversal-only), and no silent overwrites on signed consultations or prescriptions. |
| Offline PIN Hashing | `src/lib/offline-security.ts` | Quick-Unlock PINs are hashed with Web Crypto PBKDF2-SHA256 (100,000 iterations) and random 16-byte salt with constant-time comparison; plaintext PINs are never stored. |

## PoC Verification

### Unverified Email Staff-Invite Claim / Bootstrap Admin
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Email Verification Check |
| Impact | High |
| Affected File | `src/middleware/auth.ts:104`, `src/db/users.ts:159` |
| Test Scenario | Sign-in token containing a pre-registered staff email (or bootstrap admin email) with `email_verified: false`. |

#### How It Was Fixed
`requireAuth` forwards `Boolean(decoded.email_verified)` to `getOrCreateUser`, which only claims `pending:<email>` staff invitations or assigns the bootstrap `admin` role when `emailVerified === true`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Firebase token arrives at `requireAuth` (`src/middleware/auth.ts:98`) | Token cryptographically verified |
| 2 | `Boolean(decoded.email_verified)` (`false`) passed to `getOrCreateUser` (`src/middleware/auth.ts:104`) | Flag propagated |
| 3 | `if (cleanEmail && emailVerified)` and `emailVerified && cleanEmail === ADMIN_BOOTSTRAP_EMAIL` (`src/db/users.ts:191,212`) evaluate to `false` | Escalation blocked |
| 4 | New account falls through to least-privilege `customer` role | **Handled Safely** |

#### Conclusion
**Fix Verified** - An unverified identity cannot claim a pre-registered staff invitation or bootstrap administrator access.

### Non-Admin Privilege Escalation on Staff & Role Routes
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Role-Hierarchy Check |
| Impact | High |
| Affected File | `src/routes/phase6.ts:1104`, `1158`, `1296`, `1342`, `1423` |
| Test Scenario | Non-admin staff user with `employees.manage` sends `PATCH /api/admin/staff/:id` with `{ "roleSlug": "admin" }`, or with `roles.manage` submits permissions they do not possess. |

#### How It Was Fixed
Added explicit `req.appUser!.roleSlug !== 'admin'` guards preventing non-admins from assigning/modifying/deactivating `admin` accounts or granting permissions outside their own set.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated non-admin request passes `requirePermission('employees.manage')` | Request enters handler |
| 2 | Reaches `if (parsed.data.roleSlug === 'admin' && req.appUser!.roleSlug !== 'admin')` (`src/routes/phase6.ts:1427`) | Guard triggers |
| 3 | Returns HTTP `403` before any database write | **Handled Safely** |

#### Conclusion
**Fix Verified** - Non-admin staff can no longer escalate accounts or roles to administrator privileges.

### Spoofed File Upload Payload
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Binary File Signature Verification |
| Impact | Medium |
| Affected File | `src/lib/upload-security.ts:17`, `src/routes/phase4.ts`, `phase7.ts`, `phase10.ts`, `phase11.ts`, `portfolio.ts` |
| Test Scenario | Upload payload declaring `data:image/png;base64,...` containing base64-encoded HTML/SVG (`<html><script>...`) instead of PNG bytes. |

#### How It Was Fixed
Every upload route decodes the buffer and calls `hasValidFileSignature(buffer, mime)`, verifying real JPEG/PNG/WebP/PDF leading magic bytes before saving to disk; `/uploads` also emits `X-Content-Type-Options: nosniff` and `Content-Disposition: attachment` for PDFs.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Spoofed data URL arrives at upload route handler | Base64 decoded to `Buffer` |
| 2 | `hasValidFileSignature(buffer, 'image/png')` checks bytes `89 50 4E 47 0D 0A 1A 0A` | Returns `false` |
| 3 | Route returns HTTP `400` without calling `fs.writeFileSync` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Disguised non-image/non-PDF content is rejected before it touches the filesystem.

### Unauthorized Clinical File Upload & Offline Deactivated User Fallback
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Entity Permission / Offline Auth Bypass |
| Impact | Medium |
| Affected File | `src/routes/phase11.ts:693`, `src/routes/phase7.ts:353`, `src/contexts/AuthContext.tsx:177` |
| Test Scenario | (a) Staff account without clinical permissions calls `POST /api/sync/upload-file` with `entityType: 'patient_attachments'`. (b) Deactivated user reopens app offline. |

#### How It Was Fixed
Upload routes now enforce entity-specific permissions (`patients.manage`/`consultations.manage`/`vaccinations.manage`/`laboratory.manage` or `appointments.manage`), and `AuthContext` halts immediately with an error if `authorizedUsers` marks the account inactive instead of falling through to `dashboardCache`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Non-clinical staff hits `POST /api/sync/upload-file` with `entityType: 'patient_attachments'` | `hasPerm` returns `false` -> HTTP `403` |
| 2 | Deactivated user opens app offline -> `authRecord && !authRecord.isActive` (`src/contexts/AuthContext.tsx:177`) | Clears profile and returns deactivation error |
| 3 | Final result | **Handled Safely** |

#### Conclusion
**Fix Verified** - Clinical file uploads require matching permissions and deactivated accounts cannot bypass offline checks via fallback cache.
