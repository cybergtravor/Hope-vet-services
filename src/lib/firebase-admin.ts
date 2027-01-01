/**
 * @fileoverview Server-side Firebase Admin SDK initialization.
 *
 * Used by Express authentication middleware (`src/middleware/auth.ts`) and staff
 * management routes (`src/routes/staff-admin.ts`) to cryptographically verify Firebase
 * ID tokens sent by the browser and look up Auth user records.
 *
 * Note: Only `projectId` is required to verify signed ID tokens against Google's
 * public certificates; no private service-account key is embedded in this file.
 */
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Reuse the existing Admin app instance across hot reloads or repeated imports.
const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

/** Firebase Admin Auth instance used to verify client Bearer tokens. */
export const adminAuth = getAuth(adminApp);
