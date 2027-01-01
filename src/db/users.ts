/**
 * @fileoverview User provisioning, dynamic RBAC role seeding, staff activity logging,
 * and dashboard record-count summary queries.
 */
import { and, count, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { adminBootstrapEmails } from '../server/config.ts';
import {
  animals,
  appointments,
  consultations,
  customers,
  expenses,
  farms,
  farmVisits,
  invoices,
  products,
  rbacRoles,
  serviceRequests,
  staffActivityLogs,
  syncLogs,
  users,
  vaccinations,
} from './schema.ts';
import {
  BUILTIN_ROLES,
  mapLegacyRoleToSlug,
  mapSlugToLegacyEnum,
} from '../config/rbac.ts';

/**
 * Canonical legacy enum role values stored in `users.role`.
 * Fine-grained roles (e.g., `cashier`, `accountant`, custom roles) are stored in
 * `users.role_slug` and resolved against the `rbac_roles` table.
 */
export type AppRole =
  | 'admin'
  | 'veterinarian'
  | 'pharmacist'
  | 'receptionist'
  | 'field_officer'
  | 'customer';


// Cached promise prevents redundant INSERT attempts on concurrent requests.
let rolesSeededPromise: Promise<void> | null = null;

/**
 * Idempotently seeds all built-in roles defined in `src/config/rbac.ts` into
 * the `rbac_roles` table using `ON CONFLICT DO NOTHING` so administrator
 * permission edits are never overwritten on server restart.
 */
export async function ensureBuiltinRoles(): Promise<void> {
  if (rolesSeededPromise) return rolesSeededPromise;
  rolesSeededPromise = (async () => {
    try {
      for (const roleSeed of BUILTIN_ROLES) {
        await db
          .insert(rbacRoles)
          .values({
            slug: roleSeed.slug,
            name: roleSeed.name,
            description: roleSeed.description,
            isSystem: roleSeed.isSystem,
            isStaff: roleSeed.isStaff,
            permissions: roleSeed.permissions,
          })
          .onConflictDoNothing({ target: rbacRoles.slug });
      }
      // Idempotently ensure veterinarian & admin roles gain newly introduced customers.approve permission
      for (const slug of ['admin', 'veterinarian']) {
        const rows = await db.select().from(rbacRoles).where(eq(rbacRoles.slug, slug)).limit(1);
        if (rows.length > 0 && Array.isArray(rows[0].permissions) && !rows[0].permissions.includes('customers.approve')) {
          await db
            .update(rbacRoles)
            .set({ permissions: [...rows[0].permissions, 'customers.approve'], updatedAt: new Date() })
            .where(eq(rbacRoles.id, rows[0].id));
        }
      }
    } catch (err) {
      rolesSeededPromise = null;
      throw err;
    }
  })();
  return rolesSeededPromise;
}

/** Explains at start-up why nobody can reach the staff portal when no administrator exists yet. */
export async function warnIfNoAdministrator(): Promise<void> {
  const [row] = await db
    .select({ value: count() })
    .from(users)
    .where(and(eq(users.roleSlug, 'admin'), eq(users.isActive, true)));
  if (Number(row?.value ?? 0) === 0 && adminBootstrapEmails().size === 0) {
    console.warn(
      'No administrator account exists. Set ADMIN_BOOTSTRAP_EMAILS to the owner\'s email address, restart, then sign in with that verified address.',
    );
  }
}

/**
 * Resolves the authoritative `rbac_roles` row (including its `permissions` array)
 * for a user. Falls back from `roleSlug` to the mapped legacy enum role, and finally
 * to the least-privilege `customer` role if no matching role record exists.
 */
export async function resolveRolePermissions(roleSlug: string, fallbackEnumRole: string) {
  await ensureBuiltinRoles();
  const normalizedSlug =
    roleSlug && roleSlug !== 'customer'
      ? roleSlug
      : mapLegacyRoleToSlug(fallbackEnumRole);

  const rows = await db
    .select()
    .from(rbacRoles)
    .where(eq(rbacRoles.slug, normalizedSlug))
    .limit(1);

  if (rows.length > 0) {
    return rows[0];
  }

  const fallbackRows = await db
    .select()
    .from(rbacRoles)
    .where(eq(rbacRoles.slug, 'customer'))
    .limit(1);
  return fallbackRows[0] ?? null;
}

/**
 * Writes a non-blocking audit entry to `staff_activity_logs`.
 * Failures are logged to stderr so audit writes never abort primary clinic workflows.
 */
export async function logStaffActivity(params: {
  userId?: number | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  summary: string;
}) {
  try {
    await db.insert(staffActivityLogs).values({
      userId: params.userId ?? null,
      actorName: params.actorName || 'System',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
      summary: params.summary,
    });
  } catch (err) {
    console.error('Failed to record staff activity log:', err);
  }
}

/**
 * Synchronizes a verified Firebase Auth identity with the PostgreSQL `users` table.
 *
 * Resolution order:
 * 1. Existing user matching `users.uid` — updates login timestamp and normalizes role fields.
 * 2. Pre-registered staff invitation (`uid` prefixed with `'pending:'`) matching email —
 *    claims the row by replacing the placeholder UID with the real Firebase UID.
 * 3. Brand-new account — assigns `'admin'` only if the email is listed in `ADMIN_BOOTSTRAP_EMAILS`,
 *    otherwise defaults to least-privilege `'customer'`.
 */
export async function getOrCreateUser(
  uid: string,
  email: string,
  fullName?: string,
  emailVerified = false,
) {
  await ensureBuiltinRoles();
  const cleanEmail = email.trim().toLowerCase();

  try {
    const existingByUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);

    if (existingByUid.length > 0) {
      const current = existingByUid[0];
      let roleSlug = current.roleSlug || mapLegacyRoleToSlug(current.role);
      let claimed: typeof current | undefined;

      if (roleSlug === 'customer' && emailVerified) {
        if (adminBootstrapEmails().has(cleanEmail)) {
          roleSlug = 'admin';
        } else {
          // Staff invited before they had confirmed their address collect the role now.
          [claimed] = await db
            .select()
            .from(users)
            .where(eq(users.uid, `pending:${cleanEmail}`))
            .limit(1);
          if (claimed) roleSlug = claimed.roleSlug;
        }
      }

      const nextName = current.fullName || fullName || '';
      const nextEmail = cleanEmail || current.email;
      const role = mapSlugToLegacyEnum(roleSlug);
      const changed =
        role !== current.role ||
        roleSlug !== current.roleSlug ||
        nextName !== current.fullName ||
        nextEmail !== current.email;
      const lastSeen = current.lastLoginAt?.getTime() ?? 0;
      // This runs on every request, so only write when something changed or every five minutes.
      if (!changed && Date.now() - lastSeen < 5 * 60_000) return current;

      return await db.transaction(async (tx) => {
        if (claimed) await tx.delete(users).where(eq(users.id, claimed.id));
        const [updated] = await tx
          .update(users)
          .set({
            email: nextEmail,
            fullName: nextName,
            role,
            roleSlug,
            jobTitle: claimed?.jobTitle || current.jobTitle,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(users.uid, uid))
          .returning();
        return updated;
      });
    }

    // Check if an administrator pre-registered this email (pending:<email>).
    // Only claim when the identity provider has verified ownership of the email address.
    if (cleanEmail && emailVerified) {
      const preRegistered = await db
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${cleanEmail}`)
        .limit(1);

      if (preRegistered.length > 0 && preRegistered[0].uid.startsWith('pending:')) {
        const claimed = await db
          .update(users)
          .set({
            uid,
            fullName: fullName && !preRegistered[0].fullName ? fullName : preRegistered[0].fullName,
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(users.id, preRegistered[0].id))
          .returning();
        return claimed[0];
      }
    }

    const defaultRoleSlug =
      emailVerified && adminBootstrapEmails().has(cleanEmail) ? 'admin' : 'customer';
    const defaultRole: AppRole = mapSlugToLegacyEnum(defaultRoleSlug);

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail || email,
        fullName: fullName ?? '',
        role: defaultRole,
        roleSlug: defaultRoleSlug,
        lastLoginAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email: cleanEmail || email, lastLoginAt: new Date(), updatedAt: new Date() },
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Unable to verify user profile. Please try again later.', { cause: error });
  }
}

/**
 * Executes parallel `COUNT(*)` queries across core domain tables to power the
 * `/api/foundation/summary` staff health and overview endpoint.
 */
export async function getFoundationSummary() {
  try {
    const [
      customerCount,
      farmCount,
      animalCount,
      productCount,
      consultationCount,
      vaccinationCount,
      farmVisitCount,
      invoiceCount,
      expenseCount,
      requestCount,
      appointmentCount,
      syncLogCount,
    ] = await Promise.all([
      db.select({ value: count() }).from(customers),
      db.select({ value: count() }).from(farms),
      db.select({ value: count() }).from(animals),
      db.select({ value: count() }).from(products),
      db.select({ value: count() }).from(consultations),
      db.select({ value: count() }).from(vaccinations),
      db.select({ value: count() }).from(farmVisits),
      db.select({ value: count() }).from(invoices),
      db.select({ value: count() }).from(expenses),
      db.select({ value: count() }).from(serviceRequests),
      db.select({ value: count() }).from(appointments),
      db.select({ value: count() }).from(syncLogs),
    ]);

    return {
      customers: Number(customerCount[0]?.value ?? 0),
      farms: Number(farmCount[0]?.value ?? 0),
      animals: Number(animalCount[0]?.value ?? 0),
      products: Number(productCount[0]?.value ?? 0),
      consultations: Number(consultationCount[0]?.value ?? 0),
      vaccinations: Number(vaccinationCount[0]?.value ?? 0),
      farmVisits: Number(farmVisitCount[0]?.value ?? 0),
      invoices: Number(invoiceCount[0]?.value ?? 0),
      expenses: Number(expenseCount[0]?.value ?? 0),
      serviceRequests: Number(requestCount[0]?.value ?? 0),
      appointments: Number(appointmentCount[0]?.value ?? 0),
      syncLogs: Number(syncLogCount[0]?.value ?? 0),
    };
  } catch (error) {
    console.error('Failed to query foundation summary:', error);
    throw new Error('Unable to load database summary. Please try again later.', { cause: error });
  }
}
