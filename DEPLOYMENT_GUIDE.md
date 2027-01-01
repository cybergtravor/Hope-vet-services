# Deployment

The app is one Node.js process plus a PostgreSQL database and a folder for uploaded files. Any host
that offers those three works: Render, Railway, Fly.io, a cloud VM or your own server.

Hosts that only run short functions, such as Vercel or Netlify, do not suit it, because uploads need a
lasting disk and request limits are kept in memory.

## What the host needs

| Item | Value |
| :--- | :--- |
| Node.js | 22.12 or later. 24 is recommended: the Firebase library asks for it |
| Build command | `npm ci --include=dev && npm run build` |
| Before each release | `npm run db:migrate:prod` |
| Start command | `npm start` |
| Port | Taken from `PORT`, otherwise 3000 |
| Health check | `/api/health` (200 when the database answers, 503 when it does not) |
| Disk | Mounted at the folder named in `UPLOADS_DIR` |
| Instances | One. Request limits and the uploads folder are not shared between several |
| HTTPS | Required. Installing the app and offline use do not work without it |

Set the environment variables from [ENVIRONMENT_SETUP.md](ENVIRONMENT_SETUP.md).

## First deployment

1. Create the database, the disk and the web service, and set the variables.
2. In Firebase, turn on both sign-in methods and add the domain.
3. Deploy, and run `npm run db:migrate:prod`.
4. Open `/api/health` and check for `"database":"ok"`.
5. Sign in at `/portal` with an address from `ADMIN_BOOTSTRAP_EMAILS`. Confirm the email if asked.
6. Under **Staff and access**, add the other staff with the smallest role that fits.
7. Under **Website content**, add the opening hours, real photos and the vet's confirmed title.
8. Add products, opening stock and prices. Approve a price to show it on the website.
9. On a real phone: book a visit, register a client, approve them, sell one item, then turn off mobile
   data and check that the app opens again.

## An existing database

`npm run db:migrate:prod` recognises a database made before migrations existed. It records the first
migration as done and applies only the later ones. **Take a backup first.** The second migration
changes existing rows in two cases:

- A sign-in linked to several client records keeps one link. The other records stay and get a note.
- Invoices with returned goods have their outstanding balance corrected.

## Backups

Use the host's daily database backups and keep at least 7 days. Also copy the uploads folder, which
holds clinical photos and documents that are not in the database. By hand:

```bash
pg_dump --format=custom "$DATABASE_URL" > hope-$(date +%F).dump
```

Practise restoring into an empty database before you depend on a backup:

```bash
pg_restore --no-owner --dbname "$EMPTY_DATABASE_URL" hope-2027-01-01.dump
```

## Going back a version

Deploy the previous version again. Migrations so far only add to the structure, so the older code still
runs. If data itself is wrong, restore the backup taken before the release.
