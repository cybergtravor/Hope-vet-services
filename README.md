# Hope Veterinary Services

Website and clinic system for Hope Veterinary Services, Abaita Ababiri, Entebbe Road, Uganda. One
application serves:

- **The public website**: services, the vet, shop, articles, booking, on-call requests and contact.
- **The client account** (`/customer`): a client's own animals, visits, bills and reminders, after the
  clinic has approved the account.
- **The staff portal** (`/portal`): appointments, animals and medical records, pharmacy, point of
  sale, stock, money, reports, staff access and website content. Each role sees only its own screens.

It installs on a phone or computer and keeps working without internet.

## Run it on your computer

You need Node.js 22.12 or later (24 recommended) and PostgreSQL 14 or later.

```bash
npm install
cp .env.example .env      # then set DATABASE_URL and ADMIN_BOOTSTRAP_EMAILS
npm run db:migrate
npm run dev               # http://localhost:3000
```

Sign in at `/portal` with an address listed in `ADMIN_BOOTSTRAP_EMAILS`.

## Commands

| Command | What it does |
| :--- | :--- |
| `npm run dev` | Runs the app for development |
| `npm run build` | Builds the website into `dist/` and the server into `build/` |
| `npm start` | Runs the built app |
| `npm run db:migrate` | Applies database changes (`db:migrate:prod` after a build) |
| `npm run db:generate` | Writes a migration after `src/db/schema.ts` changes |
| `npm run lint` | Type check, including unused code |
| `npm test` | Server tests against a disposable database |
| `npm run test:e2e` | Browser tests |

## Where things are

| Path | Contents |
| :--- | :--- |
| `server.ts`, `src/server/` | Start-up, middleware, security headers, file access |
| `src/routes/` | API, one file per area |
| `src/services/` | Shared business rules: booking slots, sales and stock ledger, doses due, reports |
| `src/db/`, `drizzle/` | Tables and migrations |
| `src/components/public`, `customer`, `portal` | The three parts of the interface |
| `src/lib/` | Browser helpers: routing, sign-in, offline storage and sync |
| `src/config/` | Clinic details, roles, menu, default service pages |
| `tests/` | Server tests, and browser tests in `tests/e2e/` |

## Documentation

- [Environment setup](ENVIRONMENT_SETUP.md): settings, sign-in, running the tests
- [Deployment](DEPLOYMENT_GUIDE.md): hosting, first administrator, backups
- [System architecture](SYSTEM_ARCHITECTURE.md): how it fits together, and security
- [Offline use](OFFLINE_ARCHITECTURE.md)
- [Database](DATABASE_DOCUMENTATION.md)
- [Changing text, photos and settings](CUSTOMISATION_GUIDE.md)
- [User guide](USER_GUIDE.md) for staff and clients
- [Progress and open issues](PROJECT_PROGRESS.md), [test results](TESTING_REPORT.md)
