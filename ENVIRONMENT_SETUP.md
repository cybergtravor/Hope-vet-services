# Environment setup

Every setting is listed in [.env.example](.env.example). The app reads `.env` on your computer and
the host's environment variables in production.

## Settings

| Name | Needed | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | Yes | PostgreSQL address. `SQL_HOST`, `SQL_PORT`, `SQL_USER`, `SQL_PASSWORD` and `SQL_DB_NAME` also work |
| `DATABASE_SSL` | Depends on the host | `require` or `verify` for most hosted databases |
| `ADMIN_BOOTSTRAP_EMAILS` | First start | Who becomes administrator. The address must be verified |
| `APP_URL` | Production | Used in the sitemap and link previews |
| `FILE_ACCESS_SECRET` | Production | Signs access to private files. Without it, staff lose sight of photos after each restart until they reload |
| `UPLOADS_DIR` | Production | Must be on a disk that survives deployments, or uploaded files are lost |
| `TRUST_PROXY_HOPS` | If not 1 | Lets request limits see the visitor's real address |
| `GOOGLE_APPLICATION_CREDENTIALS` | Optional | Lets the portal create staff passwords and disable sign-ins |
| Resend, Africa's Talking, WhatsApp keys | Optional | Automatic email, SMS and WhatsApp messages |
| `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_MAP_ID` | Optional | Interactive map. Read when building |

Names that start with `VITE_` end up in the browser. Never put a secret in one.

## Sign-in (Firebase)

The project is set in `firebase-applet-config.json`. The web key in that file identifies the project.
It is meant to be public and is not a password. In the Firebase console:

1. Under **Authentication → Sign-in method**, turn on **Google** and **Email/Password**.
2. Under **Authentication → Settings → Authorised domains**, add the website's domain.
3. To manage staff passwords from the portal, create a service account with the *Firebase
   Authentication Admin* role, store its file on the server and point
   `GOOGLE_APPLICATION_CREDENTIALS` at it. Without it, staff sign in with Google, or create their own
   password using the address you registered for them.

## Server tests

These use a real PostgreSQL database. **Every table in it is deleted first**, so its name must end in
`_test`.

```bash
createdb hope_test
TEST_DATABASE_URL=postgres://localhost/hope_test npm test
```

## Browser tests

They need the Firebase Auth emulator, a database whose name ends in `_e2e`, and Playwright.

```bash
npx firebase-tools emulators:start --only auth --project <projectId from firebase-applet-config.json>
```

In a second terminal:

```bash
export DATABASE_URL=postgres://localhost/hope_e2e
export FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
export VITE_FIREBASE_AUTH_EMULATOR_URL=http://127.0.0.1:9099
npm install --no-save playwright && npx playwright install chromium
createdb hope_e2e && npm run build && npm run db:migrate:prod
PORT=3100 npm start &
npm run test:e2e
```

Never deploy a build made with `VITE_FIREBASE_AUTH_EMULATOR_URL` set: its sign-in only works on your
computer.
