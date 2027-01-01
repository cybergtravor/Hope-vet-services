/**
 * Access control for uploaded files.
 *
 * Website images (blog covers, gallery, catalogue) are public. Everything else, such as clinical
 * attachments, customers' animal photos and request photos, needs a signed-in user. An `<img>`
 * tag cannot send an Authorization header, so `GET /api/auth/me` issues a short-lived, signed,
 * HttpOnly cookie that is accepted for `/uploads` only.
 */
import crypto from 'crypto';
import path from 'path';
import express, { Router, type Request, type Response } from 'express';
import { and, eq, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  animals,
  appointments,
  customers,
  labOrders,
  patientAttachments,
  rbacRoles,
  serviceRequests,
  users,
} from '../db/schema.ts';
import { isProduction, UPLOADS_DIR } from './config.ts';

const COOKIE_NAME = 'hv_files';
const COOKIE_TTL_SECONDS = 12 * 60 * 60;
const PUBLIC_FILE = /^hv-web-|^hv-[0-9a-f]{8}-/;
const secret = process.env['FILE_ACCESS_SECRET']?.trim() || crypto.randomBytes(32).toString('hex');

const sign = (value: string) => crypto.createHmac('sha256', secret).update(value).digest('base64url');

export function issueFileAccessCookie(res: Response, userId: number): void {
  const body = `${userId}.${Math.floor(Date.now() / 1000) + COOKIE_TTL_SECONDS}`;
  res.cookie(COOKIE_NAME, `${body}.${sign(body)}`, {
    httpOnly: true,
    sameSite: 'strict',
    secure: isProduction,
    path: '/uploads',
    maxAge: COOKIE_TTL_SECONDS * 1000,
  });
}

export function clearFileAccessCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, { path: '/uploads' });
}

function readUserId(req: Request): number | null {
  const raw = (req.headers.cookie ?? '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE_NAME}=`))
    ?.slice(COOKIE_NAME.length + 1);
  if (!raw) return null;
  const [id, expires, signature] = decodeURIComponent(raw).split('.');
  if (!id || !expires || !signature) return null;
  const expected = Buffer.from(sign(`${id}.${expires}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return Number(expires) * 1000 > Date.now() ? Number(id) : null;
}

const STAFF_FILE_PERMISSIONS = [
  'patients.view',
  'consultations.view',
  'laboratory.view',
  'vaccinations.view',
  'appointments.view',
];

async function mayRead(userId: number, fileName: string): Promise<boolean> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user?.isActive) return false;
  if (user.roleSlug === 'admin') return true;
  const [role] = await db.select().from(rbacRoles).where(eq(rbacRoles.slug, user.roleSlug)).limit(1);
  if (role?.isStaff) return STAFF_FILE_PERMISSIONS.some((p) => role.permissions.includes(p));

  if (fileName.startsWith(`hv-cust-pet-u${user.id}-`)) return true;
  const [customer] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.userId, user.id), eq(customers.approvalStatus, 'approved')))
    .limit(1);
  if (!customer) return false;

  const url = `/uploads/${fileName}`;
  const owned = await Promise.all([
    db
      .select({ id: animals.id })
      .from(animals)
      .leftJoin(patientAttachments, eq(patientAttachments.animalId, animals.id))
      .leftJoin(labOrders, eq(labOrders.animalId, animals.id))
      .where(
        and(
          eq(animals.customerId, customer.id),
          or(
            eq(animals.photoUrl, url),
            eq(patientAttachments.fileUrl, url),
            eq(labOrders.attachmentUrl, url),
          ),
        ),
      )
      .limit(1),
    db
      .select({ id: appointments.id })
      .from(appointments)
      .where(and(eq(appointments.customerId, customer.id), eq(appointments.photoUrl, url)))
      .limit(1),
    db
      .select({ id: serviceRequests.id })
      .from(serviceRequests)
      .where(and(eq(serviceRequests.customerId, customer.id), eq(serviceRequests.photoUrl, url)))
      .limit(1),
  ]);
  return owned.some((rows) => rows.length > 0);
}

export const uploadsRouter = Router();

uploadsRouter.use(async (req, res, next) => {
  const fileName = path.basename(decodeURIComponent(req.path));
  if (PUBLIC_FILE.test(fileName)) return next();
  const userId = readUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Please sign in to open this file.' });
    return;
  }
  if (!(await mayRead(userId, fileName))) {
    res.status(403).json({ error: 'You do not have access to this file.' });
    return;
  }
  res.locals['privateFile'] = true;
  next();
});

uploadsRouter.use(
  express.static(UPLOADS_DIR, {
    dotfiles: 'ignore',
    index: false,
    setHeaders: (res, filePath) => {
      const isPrivate = Boolean((res as Response).locals['privateFile']);
      res.setHeader('Cache-Control', isPrivate ? 'private, max-age=3600' : 'public, max-age=604800');
      if (filePath.toLowerCase().endsWith('.pdf')) res.setHeader('Content-Disposition', 'attachment');
    },
  }),
  (_req, res) => {
    res.status(404).json({ error: 'File not found.' });
  },
);
