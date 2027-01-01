# System architecture

```text
Phone or computer                        Server (one Node.js process)          PostgreSQL
┌──────────────────────────────┐         ┌──────────────────────────────┐      ┌──────────┐
│ React app                    │  HTTPS  │ Express                      │      │ 57 tables│
│  public · client · staff     │ ──────► │  sign-in → role → validation │ ───► │          │
│ IndexedDB: records + queue   │ ◄────── │  routes → services           │      └──────────┘
│ Service worker: app files    │         │ uploads folder (private)     │
└──────────────┬───────────────┘         └──────────────┬───────────────┘
               └────── Firebase Authentication ─────────┘
```

Supabase is not used. Access rules are enforced in the API, not with row-level security, and the
browser never connects to the database.

## Browser

- `src/App.tsx` chooses the page from the address. Each page and staff screen is a separate download,
  fetched when first opened.
- Staff screens are defined once in `src/config/portal-modules.ts`: group, label, permission and help
  text. Their addresses are `/portal/<screen>`, with `tab`, `animal` and `q` as options.
- Pop-up windows use `Overlay` in `src/components/ui/`, which handles keyboard focus and Escape.
- Motion is plain CSS and switches off when the device asks for reduced motion.

## Server

A request passes through security headers, request limits, `requireAuth`, `requirePermission`, Zod
validation and then the route. Unexpected errors are logged and answered with a plain message, never a
stack trace.

Rules needed in more than one place live in `src/services/`:

| File | Rule |
| :--- | :--- |
| `booking-slots.ts` | One booking per time, enforced with a database lock |
| `sales-ledger.ts` | Batches by earliest expiry, stock movements, till entries, totals for every money report |
| `preventive-care.ts` | Which vaccination and deworming records still call for a next dose |
| `register-reports.ts` | Date-range lists of clinic work |

## Who can do what

A sign-in has one role. A role is a list of permissions, editable under **Staff and access**. Built-in
roles are in `src/config/rbac.ts`. Administrators can do everything, and other staff cannot hand out
more access than they hold.

Hiding a screen is for convenience. The server checks the permission on every request.

Client accounts: registered → waiting → approved, more information needed or rejected. Approved
accounts can be suspended and restored. Each step records who, when and why. Until approval, the API
returns no animal, visit or money data. After it, each query is limited to the client's own record.

## Records that cannot be quietly changed

- Signed consultations are amended, not edited. Changes to animals and clinical records are logged
  with the old and new values.
- Invoices, payments and expenses are corrected by reversal. Stock changes only through movements.
- Prescription-only medicine needs an active prescription or someone with veterinary authority.
- Mobile money, card and bank payments are marked *to check* until someone confirms them, and count as
  income only then. The app does not contact the payment networks.

## Security

- Sign-in tokens are verified on the server. Staff need a confirmed email address.
- An administrator can end a device's session or block the device.
- Clinical files and clients' photos need a signed, short-lived cookie and the right to see that
  record. Only images published on the website are public.
- Uploads are limited by size and checked by content, not by name.
- Content Security Policy, HSTS, frame and referrer protections are sent in production.
- Sign-in state, bookings and uploads have request limits.
- Secrets stay in server variables.

Known limits are listed in [PROJECT_PROGRESS.md](PROJECT_PROGRESS.md).
