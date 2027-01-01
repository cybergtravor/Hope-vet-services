# Offline use

## What works without internet

| Works | Needs a connection |
| :--- | :--- |
| Opening the installed app, and public pages | First sign-in on a device |
| Staff: clients, animals, farms, visits, consultations, prescriptions, vaccination, deworming, surgery | Approving accounts, staff access, website content |
| Sales, receipts, stock movements, invoices, payments, expenses, till entries | Dispensing, purchases, laboratory, returns, closing a till |
| Clients: viewing saved records, preparing bookings and requests | Reports |
| Filling in a registration (without a password) | Checking a booking by reference |

Anything saved offline is labelled as not yet received. It is never shown as confirmed.

## How a change travels

1. The change is saved on the device with a unique ID and joins a queue.
2. When the server answers `/api/health`, the queue is sent, owners before their animals and animals
   before their records.
3. The server stores each ID once. If its reply is lost and the change is sent again, the answer is
   "already have it".
4. The device marks the item as received only after that answer.

A sale whose connection drops during payment is saved under the same ID, so it cannot be recorded twice.

Connection problems are retried after 10 seconds and then less often, up to 5 minutes apart. After six
tries, or if the server refuses the change, the item stays under **Offline records** for someone to fix,
retry or discard. Nothing waiting is deleted automatically.

## When two people change the same thing

| Record | Result |
| :--- | :--- |
| Client, animal, consultation, prescription | The first change is kept. The second is shown beside it for someone to choose |
| Booking time already taken | The booking arrives marked as a clash |
| Sale of more than is in stock | The sale is kept and marked *to check* |
| Price changed since the sale | The price the customer paid is kept and marked *to check* |

## Shared devices

- The screen locks after 15 minutes without use. A PIN can be set to unlock it. Only a salted hash of
  the PIN is stored.
- An offline session lasts 12 hours, after which the person must sign in online.
- Signing out removes saved records but keeps work that has not been sent. That work can be sent only by
  the person who made it.
- Passwords are never saved on the device. Private files are not kept in the browser's file store.

## Where the code is

`src/lib/offline-db.ts` (storage), `sync-engine.ts` (queue), `offline-security.ts` (lock and clean-up),
`connectivity.ts` (connection check), and `src/routes/sync-push.ts` and `farms-sync.ts` on the server.
The file cache is configured in `vite.config.ts`.
