/**
 * Integration test harness: a real PostgreSQL database, the real Express app and a stand-in for
 * Firebase's user lookup. `TEST_DATABASE_URL` must name a database whose name ends in `_test`,
 * because every table in it is dropped first.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';

const url = process.env['TEST_DATABASE_URL'];
if (!url || !/_test(\?|$)/.test(url)) {
  throw new Error('Set TEST_DATABASE_URL to a disposable database whose name ends in "_test".');
}
process.env['DATABASE_URL'] = url;
process.env['UPLOADS_DIR'] = fs.mkdtempSync(path.join(os.tmpdir(), 'hope-uploads-'));
process.env['ADMIN_BOOTSTRAP_EMAILS'] = 'owner@clinic.test';
for (const key of ['RESEND_API_KEY', 'AT_API_KEY', 'WHATSAPP_TOKEN']) delete process.env[key];

const identity = createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const uid = JSON.parse(raw || '{}').localId?.[0] ?? 'unknown';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ users: [{ localId: uid, validSince: '0' }] }));
  });
});
await new Promise<void>((done) => identity.listen(0, '127.0.0.1', done));
process.env['FIREBASE_AUTH_EMULATOR_HOST'] = `127.0.0.1:${(identity.address() as AddressInfo).port}`;

const reset = new Pool({ connectionString: url });
await reset.query('drop schema if exists drizzle cascade; drop schema public cascade; create schema public');
const { runMigrations } = await import('../src/db/migrate.ts');
await runMigrations(reset);
await reset.end();

const { mapSlugToLegacyEnum } = await import('../src/config/rbac.ts');
const { createApp } = await import('../src/server/app.ts');
const { createPool } = await import('../src/db/index.ts');
const { ensureBuiltinRoles } = await import('../src/db/users.ts');
await ensureBuiltinRoles();

const server = createApp().listen(0, '127.0.0.1');
await new Promise<void>((done) => server.once('listening', done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

export const sql = createPool();
const projectId = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')).projectId as string;
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function token(email: string, options: { verified?: boolean; signedInAt?: number } = {}): string {
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: `uid-${email}`,
    user_id: `uid-${email}`,
    email,
    email_verified: options.verified ?? true,
    name: email.split('@')[0],
    auth_time: options.signedInAt ?? now,
    iat: now,
    exp: now + 3600,
  })}.`;
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export async function call(
  method: string,
  route: string,
  options: { as?: string; body?: unknown; headers?: Record<string, string>; token?: string } = {},
): Promise<Reply> {
  const auth = options.token ?? (options.as ? token(options.as) : undefined);
  const res = await fetch(base + route, {
    method,
    headers: {
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(auth ? { authorization: `Bearer ${auth}` } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Files and plain text are returned as they are.
  }
  return { status: res.status, body, headers: res.headers };
}

/** Signs in once to create the account, then gives it a staff role. */
export async function staff(email: string, roleSlug: string): Promise<string> {
  await call('GET', '/api/auth/me', { as: email });
  const legacy = mapSlugToLegacyEnum(roleSlug);
  await sql.query('update users set role_slug = $1, role = $2 where email = $3', [roleSlug, legacy, email]);
  return email;
}

export async function one<T = any>(query: string, params: unknown[] = []): Promise<T> {
  return (await sql.query(query, params)).rows[0] as T;
}

export async function stop(): Promise<void> {
  server.closeAllConnections();
  server.close();
  identity.closeAllConnections();
  identity.close();
  await sql.end();
}
