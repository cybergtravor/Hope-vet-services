/**
 * @fileoverview Veterinarian Portfolio CMS API routes (`Mukisa Isa` profile).
 *
 * Serves:
 * - Public bundle (`GET /api/public/portfolio`) returning only published education,
 *   experience, practice areas, gallery photos, and consent-approved case studies.
 * - Protected admin CMS CRUD endpoints (`admin` / `veterinarian` roles) plus
 *   authenticated image uploads saved into local `uploads/`.
 *
 * Privacy invariant: Case studies MUST remain hidden unless BOTH `customer_consent`
 * and `is_published` are `true`.
 */
import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  portfolioCases,
  portfolioEducation,
  portfolioExperience,
  portfolioGallery,
  portfolioPracticeAreas,
} from '../db/schema.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { hasValidFileSignature } from '../lib/upload-security.ts';

const router = Router();
const requireCms = requireRole(['admin', 'veterinarian']);

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function safeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// --- Schemas ---
const educationSchema = z.object({
  institution: z.string().trim().min(2).max(200),
  qualification: z.string().trim().max(200).default(''),
  course: z.string().trim().max(200).default(''),
  completionYear: z.string().trim().max(40).default(''),
  certificates: z.string().trim().max(500).default(''),
  entryType: z.enum(['education', 'training', 'workshop']).default('education'),
  notes: z.string().trim().max(1500).default(''),
  isPublished: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const experienceSchema = z.object({
  organization: z.string().trim().min(2).max(200),
  jobTitle: z.string().trim().min(2).max(160),
  responsibilities: z.string().trim().max(2500).default(''),
  startDate: z.string().trim().max(40).default(''),
  endDate: z.string().trim().max(40).default(''),
  isCurrent: z.boolean().default(false),
  achievements: z.string().trim().max(2000).default(''),
  isPublished: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const practiceAreaSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().min(4).max(1000),
  isPublished: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const caseSchema = z.object({
  title: z.string().trim().min(3).max(200),
  species: z.string().trim().min(2).max(80),
  presentingConcern: z.string().trim().min(5).max(1500),
  examinationSummary: z.string().trim().min(5).max(2000),
  treatmentApproach: z.string().trim().min(5).max(2000),
  outcome: z.string().trim().min(3).max(1500),
  photoUrls: z.array(z.string().trim().max(500)).max(6).default([]),
  caseDate: z.string().trim().max(40).default(''),
  customerConsent: z.boolean().default(false),
  isPublished: z.boolean().default(false),
});

const gallerySchema = z.object({
  title: z.string().trim().min(2).max(160),
  category: z
    .enum(['examination', 'consultation', 'farm_visit', 'livestock', 'poultry', 'activity'])
    .default('examination'),
  caption: z.string().trim().max(600).default(''),
  imageUrl: z.string().trim().min(1).max(500),
  takenDate: z.string().trim().max(40).default(''),
  isPublished: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const uploadSchema = z.object({
  dataUrl: z.string().min(30).max(4_000_000),
  originalName: z.string().max(180).optional(),
});

// --- Public Portfolio Bundle ---
router.get('/public/portfolio', async (_req, res) => {
  try {
    const [education, experience, practiceAreas, cases, gallery] = await Promise.all([
      db
        .select()
        .from(portfolioEducation)
        .where(eq(portfolioEducation.isPublished, true))
        .orderBy(asc(portfolioEducation.sortOrder), desc(portfolioEducation.id)),
      db
        .select()
        .from(portfolioExperience)
        .where(eq(portfolioExperience.isPublished, true))
        .orderBy(asc(portfolioExperience.sortOrder), desc(portfolioExperience.id)),
      db
        .select()
        .from(portfolioPracticeAreas)
        .where(eq(portfolioPracticeAreas.isPublished, true))
        .orderBy(asc(portfolioPracticeAreas.sortOrder), asc(portfolioPracticeAreas.id)),
      db
        .select()
        .from(portfolioCases)
        .where(and(eq(portfolioCases.isPublished, true), eq(portfolioCases.customerConsent, true)))
        .orderBy(desc(portfolioCases.caseDate), desc(portfolioCases.id)),
      db
        .select()
        .from(portfolioGallery)
        .where(eq(portfolioGallery.isPublished, true))
        .orderBy(asc(portfolioGallery.sortOrder), desc(portfolioGallery.id)),
    ]);

    res.json({ education, experience, practiceAreas, cases, gallery });
  } catch (error) {
    console.error('Failed to fetch public portfolio:', error);
    res.status(500).json({ error: 'Unable to load portfolio information.' });
  }
});

// --- Real Image Upload Endpoint (JPEG / PNG / WebP, max ~2MB) ---
router.post('/admin/uploads/image', requireAuth, requireCms, (req, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload payload.' });
    return;
  }

  const match = parsed.data.dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Only JPEG, PNG, and WebP images are supported.' });
    return;
  }

  const mime = match[1];
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buffer = Buffer.from(match[2], 'base64');

  if (buffer.length > 2 * 1024 * 1024) {
    res.status(400).json({ error: 'Image file must be 2 MB or smaller.' });
    return;
  }
  if (!hasValidFileSignature(buffer, mime)) {
    res.status(400).json({ error: 'Uploaded file does not match a valid JPEG, PNG, or WebP image.' });
    return;
  }

  const filename = `hv-${crypto.randomUUID()}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, path.basename(filename));
  try {
    fs.writeFileSync(fullPath, buffer);
    res.status(201).json({ url: `/uploads/${filename}` });
  } catch (error) {
    console.error('Failed to save uploaded image:', error);
    res.status(500).json({ error: 'Unable to save image file.' });
  }
});

// --- Admin Education CRUD ---
router.get('/admin/portfolio/education', requireAuth, requireCms, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(portfolioEducation)
      .orderBy(asc(portfolioEducation.sortOrder), desc(portfolioEducation.id));
    res.json({ items: rows });
  } catch {
    res.status(500).json({ error: 'Unable to load education entries.' });
  }
});

router.post('/admin/portfolio/education', requireAuth, requireCms, async (req, res) => {
  const parsed = educationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid education details.' });
    return;
  }
  try {
    const [created] = await db.insert(portfolioEducation).values(parsed.data).returning();
    res.status(201).json({ item: created });
  } catch {
    res.status(500).json({ error: 'Unable to create education entry.' });
  }
});

router.patch('/admin/portfolio/education/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const parsed = educationSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid education update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(portfolioEducation)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(portfolioEducation.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Entry not found.' });
      return;
    }
    res.json({ item: updated });
  } catch {
    res.status(500).json({ error: 'Unable to update education entry.' });
  }
});

router.delete('/admin/portfolio/education/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  try {
    await db.delete(portfolioEducation).where(eq(portfolioEducation.id, id));
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Unable to delete education entry.' });
  }
});

// --- Admin Experience CRUD ---
router.get('/admin/portfolio/experience', requireAuth, requireCms, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(portfolioExperience)
      .orderBy(asc(portfolioExperience.sortOrder), desc(portfolioExperience.id));
    res.json({ items: rows });
  } catch {
    res.status(500).json({ error: 'Unable to load experience entries.' });
  }
});

router.post('/admin/portfolio/experience', requireAuth, requireCms, async (req, res) => {
  const parsed = experienceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid experience details.' });
    return;
  }
  try {
    const [created] = await db.insert(portfolioExperience).values(parsed.data).returning();
    res.status(201).json({ item: created });
  } catch {
    res.status(500).json({ error: 'Unable to save experience entry.' });
  }
});

router.patch('/admin/portfolio/experience/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const parsed = experienceSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid experience update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(portfolioExperience)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(portfolioExperience.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Entry not found.' });
      return;
    }
    res.json({ item: updated });
  } catch {
    res.status(500).json({ error: 'Unable to update experience entry.' });
  }
});

router.delete('/admin/portfolio/experience/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  try {
    await db.delete(portfolioExperience).where(eq(portfolioExperience.id, id));
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Unable to delete experience entry.' });
  }
});

// --- Admin Practice Areas CRUD ---
router.get('/admin/portfolio/practice-areas', requireAuth, requireCms, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(portfolioPracticeAreas)
      .orderBy(asc(portfolioPracticeAreas.sortOrder), asc(portfolioPracticeAreas.id));
    res.json({ items: rows });
  } catch {
    res.status(500).json({ error: 'Unable to load practice areas.' });
  }
});

router.post('/admin/portfolio/practice-areas', requireAuth, requireCms, async (req, res) => {
  const parsed = practiceAreaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid practice area.' });
    return;
  }
  try {
    const [created] = await db.insert(portfolioPracticeAreas).values(parsed.data).returning();
    res.status(201).json({ item: created });
  } catch {
    res.status(500).json({ error: 'Unable to save practice area.' });
  }
});

router.patch('/admin/portfolio/practice-areas/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const parsed = practiceAreaSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(portfolioPracticeAreas)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(portfolioPracticeAreas.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Practice area not found.' });
      return;
    }
    res.json({ item: updated });
  } catch {
    res.status(500).json({ error: 'Unable to update practice area.' });
  }
});

router.delete('/admin/portfolio/practice-areas/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  try {
    await db.delete(portfolioPracticeAreas).where(eq(portfolioPracticeAreas.id, id));
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Unable to delete practice area.' });
  }
});

// --- Admin Case Portfolio CRUD (Strictly Enforces Customer Consent Before Publishing) ---
router.get('/admin/portfolio/cases', requireAuth, requireCms, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(portfolioCases)
      .orderBy(desc(portfolioCases.updatedAt));
    res.json({ items: rows });
  } catch {
    res.status(500).json({ error: 'Unable to load cases.' });
  }
});

router.post('/admin/portfolio/cases', requireAuth, requireCms, async (req, res) => {
  const parsed = caseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid case study fields.' });
    return;
  }
  if (parsed.data.isPublished && !parsed.data.customerConsent) {
    res.status(400).json({
      error: 'Customer consent must be confirmed before a case study can be published.',
    });
    return;
  }
  const cleanPhotos = parsed.data.photoUrls
    .map((u) => safeImageUrl(u))
    .filter((u): u is string => Boolean(u));
  try {
    const [created] = await db
      .insert(portfolioCases)
      .values({ ...parsed.data, photoUrls: cleanPhotos })
      .returning();
    res.status(201).json({ item: created });
  } catch {
    res.status(500).json({ error: 'Unable to save case study.' });
  }
});

router.patch('/admin/portfolio/cases/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const parsed = caseSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid case update.' });
    return;
  }
  try {
    const existingRows = await db
      .select()
      .from(portfolioCases)
      .where(eq(portfolioCases.id, id))
      .limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'Case study not found.' });
      return;
    }
    const existing = existingRows[0];
    const nextConsent = parsed.data.customerConsent ?? existing.customerConsent;
    const nextPublished = parsed.data.isPublished ?? existing.isPublished;
    if (nextPublished && !nextConsent) {
      res.status(400).json({
        error: 'Customer consent must be confirmed before publishing this case.',
      });
      return;
    }
    const cleanPhotos = parsed.data.photoUrls
      ? parsed.data.photoUrls.map((u) => safeImageUrl(u)).filter((u): u is string => Boolean(u))
      : undefined;

    const [updated] = await db
      .update(portfolioCases)
      .set({
        ...parsed.data,
        ...(cleanPhotos !== undefined ? { photoUrls: cleanPhotos } : {}),
        updatedAt: new Date(),
      })
      .where(eq(portfolioCases.id, id))
      .returning();
    res.json({ item: updated });
  } catch {
    res.status(500).json({ error: 'Unable to update case study.' });
  }
});

router.delete('/admin/portfolio/cases/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  try {
    await db.delete(portfolioCases).where(eq(portfolioCases.id, id));
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Unable to delete case study.' });
  }
});

// --- Admin Gallery CRUD ---
router.get('/admin/portfolio/gallery', requireAuth, requireCms, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(portfolioGallery)
      .orderBy(asc(portfolioGallery.sortOrder), desc(portfolioGallery.id));
    res.json({ items: rows });
  } catch {
    res.status(500).json({ error: 'Unable to load gallery items.' });
  }
});

router.post('/admin/portfolio/gallery', requireAuth, requireCms, async (req, res) => {
  const parsed = gallerySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid gallery item.' });
    return;
  }
  const cleanUrl = safeImageUrl(parsed.data.imageUrl);
  if (!cleanUrl) {
    res.status(400).json({ error: 'Invalid image URL.' });
    return;
  }
  try {
    const [created] = await db
      .insert(portfolioGallery)
      .values({ ...parsed.data, imageUrl: cleanUrl })
      .returning();
    res.status(201).json({ item: created });
  } catch {
    res.status(500).json({ error: 'Unable to save gallery item.' });
  }
});

router.patch('/admin/portfolio/gallery/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  const parsed = gallerySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid gallery update.' });
    return;
  }
  try {
    const cleanUrl =
      parsed.data.imageUrl !== undefined ? safeImageUrl(parsed.data.imageUrl) : undefined;
    if (parsed.data.imageUrl !== undefined && !cleanUrl) {
      res.status(400).json({ error: 'Invalid image URL.' });
      return;
    }
    const [updated] = await db
      .update(portfolioGallery)
      .set({
        ...parsed.data,
        ...(cleanUrl ? { imageUrl: cleanUrl } : {}),
        updatedAt: new Date(),
      })
      .where(eq(portfolioGallery.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Gallery item not found.' });
      return;
    }
    res.json({ item: updated });
  } catch {
    res.status(500).json({ error: 'Unable to update gallery item.' });
  }
});

router.delete('/admin/portfolio/gallery/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ID.' });
    return;
  }
  try {
    await db.delete(portfolioGallery).where(eq(portfolioGallery.id, id));
    res.json({ deleted: true });
  } catch {
    res.status(500).json({ error: 'Unable to delete gallery item.' });
  }
});

export default router;
