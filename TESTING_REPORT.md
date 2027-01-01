# Test results

Run on 1 January 2027 on Linux with Node.js 22.24, PostgreSQL, the Firebase Auth emulator and Chromium.

| Check | Command | Result |
| :--- | :--- | :--- |
| Types and unused code | `npm run lint` | No errors |
| Server tests | `npm test` | 38 passed, 0 failed |
| Browser tests, production build | `npm run test:e2e` | 23 passed, 0 failed |
| Clean install, build, migrate twice, start | see DEPLOYMENT_GUIDE.md | Worked on an empty database |
| Known weaknesses in live dependencies | `npm audit --omit=dev` | None |
| Known weaknesses in build tools | `npm audit` | 8 moderate, none in the running app |

## What the server tests cover

Each uses a real database and real requests.

- **Access:** the first administrator, unverified staff, signed-out devices, staff giving out too much
  access, private files, and clients kept to their own data.
- **Bookings:** five people asking for one time at once, repeats, past dates, looking up a booking.
- **Accounts:** linking a returning client, and refusing an unrelated record.
- **Money and stock:** batches by expiry, two tills selling the last item, repeated checkouts, credit,
  prescription-only medicine, returns, refunds, reversals, closing a till, and reports that agree.
- **Offline:** a full day's records sent twice, two devices changing the same client, animal or
  consultation at the same moment, records arriving before their owner, and sales at an old price.
- **Large lists:** 700 clients and animals, 450 products and old unpaid invoices all stay reachable.

## What the browser tests cover

Public pages at 360 and 1280 pixels, booking a visit, registering, approval by the vet, adding an animal
on a phone, pop-ups by keyboard, search, every staff screen at 390 pixels, exporting a report, a sale and
its stock change, blocked screens, reopening the app offline, and an offline sale sent once.

## Speed on a slow phone

Simulated: 360-pixel screen, processor slowed four times, about 1.6 Mbps.

| Page | Main content shown | Before compression |
| :--- | :--- | :--- |
| Home | 1.9 s | 4.3 s |
| Services | 2.8 s | 5.1 s |
| Book a visit | 2.1 s | 4.6 s |
| Sign in | 2.3 s | 5.2 s |

Layout movement while loading fell from 0.31 to almost nothing on Services and Book a visit.

## Not tested

- The live Firebase project, including real email confirmation, Google sign-in and staff passwords.
- Email, SMS and WhatsApp delivery, and the interactive map, because no keys were available.
- A real Android phone or iPhone, Safari and Firefox, a barcode scanner and a receipt printer.
- A full screen-reader review.
- A copy of the clinic's real database, and many people using the system at once.
