/**
 * @fileoverview Core offline-first synchronisation engine.
 *
 * WARNING FOR MAINTAINERS: Do not casually modify queue ordering, `clientMutationId`
 * generation, conflict policies, or backoff calculations. Changes here directly affect
 * clinical record integrity, stock levels, and duplicate prevention across field devices.
 *
 * Sync lifecycle:
 * 1. `queueOfflineMutation()` atomically writes to the local mirror, `syncQueue`, and `syncHistory`.
 * 2. `flushSyncQueue()` orders items by `ENTITY_PRIORITY` (parents before children), respects
 *    exponential backoff (`computeBackoffIso`), and routes items to customer, public, or staff
 *    (`/api/sync/push`) endpoints, followed by queued binary Blob uploads (`/api/sync/upload-file`).
 * 3. `pullPermittedOfflineSnapshot()` downloads permission-filtered server data via `/api/sync/pull`.
 */
import { auth, authFetch } from './firebase.ts';
import {
  getDeviceId,
  offlineDb,
  pruneOldOfflineRecords,
  setOfflineMeta,
  type ConflictPolicy,
  type LocalPendingFile,
  type LocalSyncQueueItem,
  type SyncEntityType,
} from './offline-db.ts';
import { createMutationId } from './utils.ts';

/** Maximum automatic retries for transient network / 5xx errors before pausing for manual review. */
export const MAX_TRANSIENT_RETRIES = 6;

function isPermanentErrorMessage(message?: string, httpStatus?: number): boolean {
  if (httpStatus !== undefined) {
    if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403 || httpStatus === 404 || httpStatus === 422) {
      return true;
    }
    if (httpStatus >= 500 || httpStatus === 408 || httpStatus === 429) {
      return false;
    }
  }
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('forbidden') ||
    lower.includes('insufficient permission') ||
    lower.includes('invalid ') ||
    lower.includes('validation') ||
    lower.includes('not found') ||
    lower.includes('cannot ') ||
    lower.includes('unauthorized') ||
    lower.includes('missing ') ||
    lower.includes('rejected')
  );
}

async function checkServerReachable(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch('/api/health', { cache: 'no-store', signal: controller.signal });
    window.clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

/** Assigns the safety policy enforced when a record clashes with newer server state. */
function getConflictPolicy(entityType: SyncEntityType): ConflictPolicy {
  if (entityType === 'consultations' || entityType === 'prescriptions' || entityType === 'surgeries') {
    return 'clinical_no_overwrite';
  }
  if (
    entityType === 'invoices' ||
    entityType === 'sales' ||
    entityType === 'payments' ||
    entityType === 'supplier_payments' ||
    entityType === 'expenses' ||
    entityType === 'cash_movements'
  ) {
    return 'financial_immutable';
  }
  if (entityType === 'stock_transactions') {
    return 'inventory_ledger';
  }
  if (entityType === 'appointments') {
    return 'appointment_flag';
  }
  return 'standard';
}

function getTableForEntity(entityType: SyncEntityType) {
  switch (entityType) {
    case 'customers':
      return offlineDb.customers;
    case 'farms':
      return offlineDb.farms;
    case 'animals':
      return offlineDb.animals;
    case 'stock_transactions':
      return offlineDb.stockTransactions;
    case 'consultations':
      return offlineDb.consultations;
    case 'prescriptions':
      return offlineDb.prescriptions;
    case 'vaccinations':
      return offlineDb.vaccinations;
    case 'dewormings':
      return offlineDb.dewormings;
    case 'surgeries':
      return offlineDb.surgeries;
    case 'farm_visits':
      return offlineDb.farmVisits;
    case 'herd_events':
      return offlineDb.herdEvents;
    case 'follow_ups':
      return offlineDb.followUps;
    case 'customer_feedback':
      return offlineDb.customerFeedback;
    case 'invoices':
    case 'sales':
      return offlineDb.invoices;
    case 'payments':
    case 'supplier_payments':
      return offlineDb.payments;
    case 'cash_movements':
      return offlineDb.cashMovements;
    case 'expenses':
      return offlineDb.expenses;
    case 'service_requests':
      return offlineDb.serviceRequests;
    case 'appointments':
      return offlineDb.appointments;
    case 'contact_messages':
      return offlineDb.contactMessages;
    case 'customer_registrations':
      return offlineDb.customerRegistrations;
    case 'notification_reads':
    case 'vet_instructions':
      return offlineDb.contactMessages;
  }
}

/**
 * Topological sync order (lower numbers push first) so parent rows (customers -> farms -> animals)
 * receive server IDs before dependent child rows (consultations -> prescriptions -> invoices).
 */
const ENTITY_PRIORITY: Record<SyncEntityType, number> = {
  customers: 1,
  farms: 2,
  animals: 3,
  appointments: 4,
  service_requests: 4,
  contact_messages: 4,
  customer_registrations: 4,
  farm_visits: 5,
  herd_events: 6,
  follow_ups: 6,
  consultations: 5,
  prescriptions: 6,
  vaccinations: 6,
  dewormings: 6,
  surgeries: 6,
  stock_transactions: 7,
  invoices: 8,
  sales: 8,
  payments: 9,
  supplier_payments: 9,
  cash_movements: 9,
  expenses: 9,
  customer_feedback: 10,
  vet_instructions: 10,
  notification_reads: 11,
};

/** Exponential retry backoff starting at 10s, capped at 5 minutes (300s). */
function computeBackoffIso(retryCount: number): string {
  const delaySec = Math.min(300, Math.pow(2, Math.min(retryCount, 8)) * 5);
  return new Date(Date.now() + delaySec * 1000).toISOString();
}

/**
 * Atomically records an offline mutation inside a Dexie transaction so the UI mirror,
 * outbound `syncQueue`, and user-visible `syncHistory` never fall out of sync.
 * Duplicate calls with the same `explicitMutationId` are ignored safely.
 */
export async function queueOfflineMutation(
  entityType: SyncEntityType,
  operation: 'create' | 'update' | 'delete',
  payload: Record<string, unknown>,
  explicitMutationId?: string,
  baseVersion?: number,
  dependsOn?: string[],
): Promise<string> {
  const clientMutationId = explicitMutationId ?? createMutationId();
  const now = new Date().toISOString();
  const deviceId = getDeviceId();
  const ownerUid = auth.currentUser?.uid;
  const conflictPolicy = getConflictPolicy(entityType);

  // Defense-in-depth: never persist passwords or secrets in local IndexedDB queues
  const safePayload: Record<string, unknown> = { ...payload };
  for (const secretKey of ['password', 'confirmPassword', 'passcode', 'token']) {
    if (secretKey in safePayload) {
      delete safePayload[secretKey];
    }
  }

  await offlineDb.transaction(
    'rw',
    offlineDb.syncQueue,
    offlineDb.syncHistory,
    getTableForEntity(entityType),
    async () => {
      const existing = await offlineDb.syncQueue
        .where('clientMutationId')
        .equals(clientMutationId)
        .first();
      if (existing) return;

      await offlineDb.syncQueue.add({
        clientMutationId,
        deviceId,
        ownerUid,
        entityType,
        operation,
        baseVersion,
        dependsOn,
        conflictPolicy,
        payload: safePayload,
        status: 'pending',
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      });

      if (entityType !== 'notification_reads' && entityType !== 'vet_instructions') {
        await getTableForEntity(entityType).put({
          clientMutationId,
          entityType,
          ownerUid,
          data: safePayload,
          syncState: 'pending',
          version: baseVersion ?? 1,
          updatedAt: now,
        });
      }

      await offlineDb.syncHistory.add({
        clientMutationId,
        entityType,
        operation,
        status: 'queued',
        message: 'Saved locally on this device; awaiting sync.',
        timestamp: now,
      });
    },
  );

  return clientMutationId;
}

/** Stores a binary file Blob (photo/PDF) in IndexedDB `pendingFiles` for background upload. */
export async function queuePendingFileUpload(params: {
  entityType: LocalPendingFile['entityType'];
  file: Blob;
  fileName: string;
  mimeType: string;
  entityServerId?: number | null;
  entityMutationId?: string | null;
}): Promise<string> {
  const fileId = `file-${createMutationId()}`;
  const now = new Date().toISOString();
  await offlineDb.pendingFiles.put({
    fileId,
    ownerUid: auth.currentUser?.uid,
    entityType: params.entityType,
    entityServerId: params.entityServerId ?? null,
    entityMutationId: params.entityMutationId ?? null,
    fileName: params.fileName,
    mimeType: params.mimeType,
    sizeBytes: params.file.size,
    blob: params.file,
    status: 'pending',
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  });
  return fileId;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read local file blob.'));
    reader.readAsDataURL(blob);
  });
}

function orderByDependencies(items: LocalSyncQueueItem[]): LocalSyncQueueItem[] {
  return [...items].sort((a, b) => {
    const pa = ENTITY_PRIORITY[a.entityType] ?? 99;
    const pb = ENTITY_PRIORITY[b.entityType] ?? 99;
    if (pa !== pb) return pa - pb;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export interface SyncRunSummary {
  attempted: number;
  applied: number;
  duplicates: number;
  conflicts: number;
  errors: number;
  filesUploaded: number;
  completedAt: string;
}

export interface SyncProgressEvent {
  phase: 'idle' | 'queue' | 'files' | 'done';
  processed: number;
  total: number;
}

// Single-flight lock prevents overlapping sync flushes when multiple events fire together.
let activeSyncPromise: Promise<SyncRunSummary> | null = null;

/** Resets all failed queue entries and file uploads to `pending` for immediate retry. */
export async function retryFailedMutations(): Promise<number> {
  const failed = await offlineDb.syncQueue.where('status').equals('error').toArray();
  const now = new Date().toISOString();
  for (const item of failed) {
    if (item.id !== undefined) {
      await offlineDb.syncQueue.update(item.id, {
        status: 'pending',
        errorKind: undefined,
        retryCount: 0,
        nextRetryAt: undefined,
        updatedAt: now,
      });
    }
  }
  const failedFiles = await offlineDb.pendingFiles.where('status').equals('error').toArray();
  for (const f of failedFiles) {
    await offlineDb.pendingFiles.update(f.fileId, { status: 'pending', retryCount: 0, updatedAt: now });
  }
  return failed.length + failedFiles.length;
}

/**
 * Resolves a conflicted queue item manually from the Offline Sync Center.
 * `'discard'` marks the local edit resolved while keeping the authoritative server copy;
 * `'retry'` resets retry counters and re-queues the mutation.
 */
export async function resolveQueueConflict(
  clientMutationId: string,
  action: 'discard' | 'retry',
): Promise<void> {
  const item = await offlineDb.syncQueue
    .where('clientMutationId')
    .equals(clientMutationId)
    .first();
  if (!item || item.id === undefined) return;
  const now = new Date().toISOString();
  if (action === 'discard') {
    await offlineDb.syncQueue.update(item.id, {
      status: 'synced',
      lastError: 'Resolved locally: kept server version and discarded local edit.',
      updatedAt: now,
    });
    const tbl = getTableForEntity(item.entityType);
    const localRec = await tbl.get(clientMutationId);
    if (localRec) {
      await tbl.put({ ...localRec, syncState: 'synced', updatedAt: now });
    }
    await offlineDb.syncHistory.add({
      clientMutationId,
      entityType: item.entityType,
      operation: item.operation,
      status: 'resolved',
      message: 'Conflict resolved by discarding local copy.',
      timestamp: now,
    });
  } else {
    await offlineDb.syncQueue.update(item.id, {
      status: 'pending',
      errorKind: undefined,
      nextRetryAt: undefined,
      retryCount: 0,
      updatedAt: now,
    });
  }
}

/**
 * Pushes ready offline mutations (up to 50 staff items per batch) and queued file uploads.
 * Coalesces concurrent calls via `activeSyncPromise` so duplicate HTTP batches cannot race.
 */
export async function flushSyncQueue(options?: {
  ignoreBackoff?: boolean;
  onProgress?: (progress: SyncProgressEvent) => void;
}): Promise<SyncRunSummary> {
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    const summary: SyncRunSummary = {
      attempted: 0,
      applied: 0,
      duplicates: 0,
      conflicts: 0,
      errors: 0,
      filesUploaded: 0,
      completedAt: new Date().toISOString(),
    };

    if (!(await checkServerReachable())) {
      return summary;
    }

    const nowMs = Date.now();
    const rawPending = await offlineDb.syncQueue
      .where('status')
      .anyOf(['pending', 'error'])
      .sortBy('createdAt');

    const readyItems = rawPending.filter((item) => {
      if (item.status === 'pending') return true;
      if (options?.ignoreBackoff) return true;
      // Never auto-retry permanent validation/permission failures or exhausted retry counts
      if (item.errorKind === 'permanent') return false;
      if (item.retryCount >= MAX_TRANSIENT_RETRIES) return false;
      if (!item.nextRetryAt) return true;
      return new Date(item.nextRetryAt).getTime() <= nowMs;
    });

    const syncedMutationIds = new Set(
      (await offlineDb.syncQueue.where('status').equals('synced').toArray()).map(
        (x) => x.clientMutationId,
      ),
    );

    const currentUid = auth.currentUser?.uid;
    const belongsToCurrentUser = (ownerUid?: string) => !ownerUid || !currentUid || ownerUid === currentUid;

    const orderedItems = orderByDependencies(readyItems);
    const pendingFiles = (
      await offlineDb.pendingFiles
        .where('status')
        .anyOf(['pending', 'error'])
        .toArray()
    ).filter((pf) => belongsToCurrentUser(pf.ownerUid));
    const totalWork = orderedItems.length + pendingFiles.length;
    let processed = 0;

    if (totalWork === 0) return summary;
    options?.onProgress?.({ phase: 'queue', processed: 0, total: totalWork });

    const isCustomerScoped = (item: LocalSyncQueueItem) =>
      item.operation === 'create' &&
      item.payload['customerScoped'] === true &&
      (item.entityType === 'appointments' ||
        item.entityType === 'service_requests' ||
        item.entityType === 'animals' ||
        item.entityType === 'notification_reads' ||
        item.entityType === 'customer_feedback');

    const isPublicEntity = (item: LocalSyncQueueItem) =>
      item.operation === 'create' &&
      !isCustomerScoped(item) &&
      (item.entityType === 'service_requests' ||
        item.entityType === 'appointments' ||
        item.entityType === 'contact_messages' ||
        item.entityType === 'customer_registrations');

    const customerScopedItems = orderedItems.filter(
      (item) => isCustomerScoped(item) && belongsToCurrentUser(item.ownerUid),
    );
    const publicRequests = orderedItems.filter(isPublicEntity);
    const batchIds = new Set(orderedItems.map((x) => x.clientMutationId));
    const failedOrConflictedIds = new Set(
      (await offlineDb.syncQueue.where('status').anyOf(['error', 'conflict']).toArray()).map(
        (x) => x.clientMutationId,
      ),
    );
    const staffItems = orderedItems.filter((item) => {
      if (isPublicEntity(item) || isCustomerScoped(item)) return false;
      if (!belongsToCurrentUser(item.ownerUid)) return false;
      // Ensure dependency parents have either synced or are queued earlier in this same batch
      if (item.dependsOn && item.dependsOn.length > 0) {
        const blocked = item.dependsOn.some((depId) => {
          if (syncedMutationIds.has(depId)) return false;
          if (failedOrConflictedIds.has(depId)) return true;
          const parentInBatch = batchIds.has(depId);
          return !parentInBatch;
        });
        if (blocked) return false;
      }
      return true;
    });

    const markItem = async (
      item: LocalSyncQueueItem,
      queueStatus: LocalSyncQueueItem['status'],
      historyStatus: 'applied' | 'duplicate' | 'conflict' | 'error',
      message?: string,
      serverPatch?: Record<string, unknown>,
      serverId?: number,
      reference?: string,
      errorKind?: 'transient' | 'permanent',
    ) => {
      const now = new Date().toISOString();
      const nextRetries = queueStatus === 'error' ? item.retryCount + 1 : item.retryCount;
      const resolvedErrorKind =
        queueStatus === 'error'
          ? (errorKind ?? (isPermanentErrorMessage(message) ? 'permanent' : 'transient'))
          : undefined;
      if (item.id !== undefined) {
        await offlineDb.syncQueue.update(item.id, {
          status: queueStatus,
          errorKind: resolvedErrorKind,
          retryCount: nextRetries,
          lastAttemptAt: now,
          nextRetryAt:
            queueStatus === 'error' && resolvedErrorKind !== 'permanent' && nextRetries < MAX_TRANSIENT_RETRIES
              ? computeBackoffIso(nextRetries)
              : undefined,
          lastError: queueStatus === 'error' || queueStatus === 'conflict' ? message : undefined,
          serverAcknowledgement:
            queueStatus === 'synced'
              ? { serverId, reference, acknowledgedAt: now }
              : item.serverAcknowledgement,
          updatedAt: now,
        });
      }
      if (queueStatus === 'synced') {
        syncedMutationIds.add(item.clientMutationId);
      }
      await offlineDb.syncHistory.add({
        clientMutationId: item.clientMutationId,
        entityType: item.entityType,
        operation: item.operation,
        status: historyStatus,
        message,
        timestamp: now,
      });
      if (queueStatus === 'synced' || queueStatus === 'conflict') {
        const localTable = getTableForEntity(item.entityType);
        const rec = await localTable.get(item.clientMutationId);
        if (rec) {
          await localTable.put({
            ...rec,
            serverId: serverId ?? rec.serverId,
            data: serverPatch ? { ...rec.data, ...serverPatch } : rec.data,
            syncState: queueStatus === 'synced' ? 'synced' : 'conflict',
            updatedAt: now,
          });
        }
        if (item.entityType === 'invoices' || item.entityType === 'sales') {
          const saleRec = await offlineDb.sales.get(item.clientMutationId);
          if (saleRec) {
            await offlineDb.sales.put({
              ...saleRec,
              serverId: serverId ?? saleRec.serverId,
              syncState: queueStatus === 'synced' ? 'synced' : 'conflict',
              updatedAt: now,
            });
          }
        }
      }
      processed += 1;
      options?.onProgress?.({ phase: 'queue', processed, total: totalWork });
    };

    const uploadedInPass = new Set<string>();
    const uploadAttachedPhotos = async (
      entityMutationId: string,
      uploadEndpoint: string,
      useAuth: boolean,
    ): Promise<string | null> => {
      const matched = pendingFiles.filter(
        (pf) =>
          pf.entityMutationId === entityMutationId &&
          (pf.entityType === 'appointments' || pf.entityType === 'service_requests') &&
          !uploadedInPass.has(pf.fileId),
      );
      if (matched.length === 0) return null;
      const pf = matched[0];
      try {
        await offlineDb.pendingFiles.update(pf.fileId, { status: 'uploading' });
        const dataUrl = await blobToBase64(pf.blob);
        const res = useAuth
          ? await authFetch(uploadEndpoint, {
              method: 'POST',
              body: JSON.stringify({ dataUrl }),
            })
          : await fetch(uploadEndpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ dataUrl }),
            });
        if (res.ok) {
          const uploaded = (await res.json()) as { url?: string };
          if (uploaded.url) {
            const now = new Date().toISOString();
            await offlineDb.pendingFiles.update(pf.fileId, {
              status: 'uploaded',
              uploadedUrl: uploaded.url,
              updatedAt: now,
            });
            uploadedInPass.add(pf.fileId);
            summary.filesUploaded += 1;
            return uploaded.url;
          }
        }
      } catch {
        // Leave pending file queued for retry on next flush
      }
      return null;
    };

    if (customerScopedItems.length > 0 && auth.currentUser) {
      for (const item of customerScopedItems) {
        summary.attempted += 1;
        const endpoint =
          item.entityType === 'appointments'
            ? '/api/customer/appointments'
            : item.entityType === 'animals'
              ? '/api/customer/animals'
              : item.entityType === 'customer_feedback'
                ? '/api/customer/feedback'
                : item.entityType === 'notification_reads'
                  ? `/api/notifications/${Number(item.payload['notificationId']) || 0}/read`
                  : '/api/customer/service-requests';
        const cleanPayload = { ...item.payload };
        delete cleanPayload['customerScoped'];
        if (
          !cleanPayload['photoUrl'] &&
          (item.entityType === 'appointments' || item.entityType === 'service_requests')
        ) {
          const uploadedPhotoUrl = await uploadAttachedPhotos(
            item.clientMutationId,
            '/api/customer/uploads/animal-photo',
            true,
          );
          if (uploadedPhotoUrl) {
            cleanPayload['photoUrl'] = uploadedPhotoUrl;
          }
        }
        try {
          const res = await authFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify({ ...cleanPayload, clientMutationId: item.clientMutationId }),
          });
          if (res.ok) {
            const data = (await res.json()) as {
              duplicate?: boolean;
              appointment?: { id?: number; bookingRef?: string; status?: string };
              request?: { id?: number; bookingRef?: string | null; status?: string };
              animal?: { id?: number; animalCode?: string | null; status?: string };
              feedback?: { id?: number; status?: string };
            };
            const rec = data.appointment ?? data.request ?? data.animal ?? data.feedback;
            await markItem(
              item,
              'synced',
              data.duplicate ? 'duplicate' : 'applied',
              data.duplicate ? 'Already recorded in your account.' : 'Received by Hope Veterinary Services.',
              { serverStatus: rec?.status ?? 'pending' },
              rec?.id,
              data.appointment?.bookingRef ?? data.request?.bookingRef ?? data.animal?.animalCode ?? undefined,
            );
            if (data.duplicate) summary.duplicates += 1;
            else summary.applied += 1;
          } else if (res.status === 409) {
            const err = (await res.json().catch(() => ({}))) as { error?: string };
            await markItem(item, 'conflict', 'conflict', err.error ?? 'Request conflicted with clinic availability.');
            summary.conflicts += 1;
          } else {
            const err = (await res.json().catch(() => ({}))) as { error?: string };
            const msg = err.error ?? 'Unable to sync customer request.';
            await markItem(
              item,
              'error',
              'error',
              msg,
              undefined,
              undefined,
              undefined,
              isPermanentErrorMessage(msg, res.status) ? 'permanent' : 'transient',
            );
            summary.errors += 1;
          }
        } catch {
          await markItem(item, 'error', 'error', 'Network error during sync.', undefined, undefined, undefined, 'transient');
          summary.errors += 1;
        }
      }
    }

    for (const item of publicRequests) {
      summary.attempted += 1;
      const endpoint =
        item.entityType === 'appointments'
          ? '/api/public/appointments'
          : item.entityType === 'contact_messages'
            ? '/api/public/contact'
            : item.entityType === 'customer_registrations'
              ? '/api/public/customer-registrations'
              : '/api/service-requests';
      const publicPayload = { ...item.payload };
      if (
        !publicPayload['photoUrl'] &&
        (item.entityType === 'appointments' || item.entityType === 'service_requests')
      ) {
        const uploadedPhotoUrl = await uploadAttachedPhotos(
          item.clientMutationId,
          '/api/public/uploads/request-photo',
          false,
        );
        if (uploadedPhotoUrl) {
          publicPayload['photoUrl'] = uploadedPhotoUrl;
        }
      }
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...publicPayload,
            clientMutationId: item.clientMutationId,
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            duplicate?: boolean;
            appointment?: { id?: number; bookingRef?: string; status?: string };
            request?: { id?: number; bookingRef?: string | null; status?: string };
            contactMessage?: { id?: number; status?: string };
            registration?: { id?: number; approvalStatus?: string };
          };
          const record = data.appointment ?? data.request ?? data.contactMessage ?? data.registration;
          const ref = data.appointment?.bookingRef ?? data.request?.bookingRef ?? undefined;
          const serverPatch: Record<string, unknown> = {
            serverStatus:
              data.registration?.approvalStatus ??
              (record && 'status' in record ? record.status : undefined) ??
              'pending',
          };
          if (ref) serverPatch['bookingRef'] = ref;
          await markItem(
            item,
            'synced',
            data.duplicate ? 'duplicate' : 'applied',
            data.duplicate
              ? 'Already recorded on server.'
              : item.entityType === 'customer_registrations'
                ? 'Registration submitted — awaiting veterinarian approval.'
                : 'Synced to clinic server.',
            serverPatch,
            record?.id,
            ref,
          );
          if (data.duplicate) summary.duplicates += 1;
          else summary.applied += 1;
        } else if (res.status === 409) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          await markItem(
            item,
            'conflict',
            'conflict',
            err.error ?? 'Requested appointment slot is no longer available. Please choose another time.',
          );
          summary.conflicts += 1;
        } else {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          const msg = err.error ?? 'Server rejected request.';
          await markItem(
            item,
            'error',
            'error',
            msg,
            undefined,
            undefined,
            undefined,
            isPermanentErrorMessage(msg, res.status) ? 'permanent' : 'transient',
          );
          summary.errors += 1;
        }
      } catch {
        await markItem(item, 'error', 'error', 'Network error during sync.', undefined, undefined, undefined, 'transient');
        summary.errors += 1;
      }
    }

    if (staffItems.length > 0 && auth.currentUser) {
      const batch = staffItems.slice(0, 50);
      summary.attempted += batch.length;
      try {
        const res = await authFetch('/api/sync/push', {
          method: 'POST',
          body: JSON.stringify({
            mutations: batch.map((m) => ({
              clientMutationId: m.clientMutationId,
              deviceId: m.deviceId,
              entityType: m.entityType,
              operation: m.operation,
              baseVersion: m.baseVersion,
              payload: m.payload,
            })),
          }),
        });
        if (res.status === 401) {
          const err = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
          if (err.code === 'SESSION_REVOKED') {
            window.dispatchEvent(new CustomEvent('hvs-session-revoked', { detail: err.error }));
          }
          summary.errors += batch.length;
        } else if (res.ok) {
          const data = (await res.json()) as {
            results: Array<{
              clientMutationId: string;
              status: 'applied' | 'duplicate' | 'conflict' | 'error';
              message?: string;
              serverId?: number;
              reference?: string;
            }>;
          };
          for (const result of data.results) {
            const match = batch.find((b) => b.clientMutationId === result.clientMutationId);
            if (!match) continue;
            if (result.status === 'applied') {
              summary.applied += 1;
              await markItem(
                match,
                'synced',
                'applied',
                result.message ?? 'Synced and acknowledged by server.',
                result.reference ? { serverRef: result.reference } : undefined,
                result.serverId,
                result.reference,
              );
            } else if (result.status === 'duplicate') {
              summary.duplicates += 1;
              await markItem(
                match,
                'synced',
                'duplicate',
                'Duplicate prevented by transaction ID.',
                undefined,
                result.serverId,
                result.reference,
              );
            } else if (result.status === 'conflict') {
              summary.conflicts += 1;
              await markItem(
                match,
                'conflict',
                'conflict',
                result.message ?? 'Conflict policy triggered; review required.',
                undefined,
                result.serverId,
                result.reference,
              );
            } else {
              summary.errors += 1;
              await markItem(
                match,
                'error',
                'error',
                result.message ?? 'Sync failed.',
                undefined,
                undefined,
                undefined,
                isPermanentErrorMessage(result.message) ? 'permanent' : 'transient',
              );
            }
          }
        } else {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          const msg = err.error ?? `Sync batch rejected (HTTP ${res.status}).`;
          const kind = isPermanentErrorMessage(msg, res.status) ? 'permanent' : 'transient';
          for (const m of batch) {
            await markItem(m, 'error', 'error', msg, undefined, undefined, undefined, kind);
            summary.errors += 1;
          }
        }
      } catch {
        for (const m of batch) {
          await markItem(m, 'error', 'error', 'Network error during sync.', undefined, undefined, undefined, 'transient');
          summary.errors += 1;
        }
      }
    }

    // Upload queued pending file Blobs (photos/attachments) when online & authenticated
    const remainingPendingFiles = pendingFiles.filter((pf) => !uploadedInPass.has(pf.fileId));
    if (remainingPendingFiles.length > 0 && auth.currentUser) {
      options?.onProgress?.({ phase: 'files', processed, total: totalWork });
      for (const pf of remainingPendingFiles) {
        try {
          await offlineDb.pendingFiles.update(pf.fileId, { status: 'uploading' });
          const dataBase64 = await blobToBase64(pf.blob);
          const res = await authFetch('/api/sync/upload-file', {
            method: 'POST',
            body: JSON.stringify({
              entityType: pf.entityType,
              entityServerId: pf.entityServerId,
              entityMutationId: pf.entityMutationId,
              fileName: pf.fileName,
              mimeType: pf.mimeType,
              dataBase64,
            }),
          });
          if (res.ok) {
            const d = (await res.json()) as { fileUrl: string };
            const now = new Date().toISOString();
            await offlineDb.pendingFiles.update(pf.fileId, {
              status: 'uploaded',
              uploadedUrl: d.fileUrl,
              updatedAt: now,
            });
            await offlineDb.syncHistory.add({
              clientMutationId: pf.fileId,
              entityType:
                pf.entityType === 'service_requests'
                  ? 'service_requests'
                  : pf.entityType === 'appointments'
                    ? 'appointments'
                    : 'animals',
              operation: 'upload',
              status: 'file_uploaded',
              message: `Uploaded ${pf.fileName} (${Math.round(pf.sizeBytes / 1024)} KB).`,
              timestamp: now,
            });
            summary.filesUploaded += 1;
          } else {
            await offlineDb.pendingFiles.update(pf.fileId, {
              status: 'error',
              retryCount: pf.retryCount + 1,
              lastError: 'Server rejected file upload.',
              updatedAt: new Date().toISOString(),
            });
            summary.errors += 1;
          }
        } catch {
          await offlineDb.pendingFiles.update(pf.fileId, {
            status: 'error',
            retryCount: pf.retryCount + 1,
            lastError: 'Network error uploading file.',
            updatedAt: new Date().toISOString(),
          });
          summary.errors += 1;
        }
        processed += 1;
        options?.onProgress?.({ phase: 'files', processed, total: totalWork });
      }
    }

    summary.completedAt = new Date().toISOString();
    if (summary.applied > 0 || summary.duplicates > 0 || summary.filesUploaded > 0) {
      if (summary.errors === 0) {
        await setOfflineMeta('last_successful_sync_at', summary.completedAt);
      }
      // Download authoritative server-side changes after pushing offline updates (staff only)
      if (staffItems.length > 0 && auth.currentUser) {
        await pullPermittedOfflineSnapshot().catch(() => undefined);
      }
      // Apply device local data retention rules for old synced records/history
      await pruneOldOfflineRecords().catch(() => undefined);
    }
    options?.onProgress?.({ phase: 'done', processed: totalWork, total: totalWork });
    return summary;
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
}

/**
 * Downloads a permission-scoped read-only snapshot from `GET /api/sync/pull` and replaces
 * previously synced local rows while preserving any unsynced (`syncState !== 'synced'`) edits.
 */
export async function pullPermittedOfflineSnapshot(): Promise<{
  pulledAt: string;
  scope: string[];
  counts: Record<string, number>;
}> {
  const res = await authFetch('/api/sync/pull');
  if (res.status === 401) {
    const err = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
    if (err.code === 'SESSION_REVOKED') {
      window.dispatchEvent(new CustomEvent('hvs-session-revoked', { detail: err.error }));
    }
    throw new Error(err.error ?? 'Authentication expired.');
  }
  if (!res.ok) {
    throw new Error('Unable to download permitted offline records.');
  }
  const data = (await res.json()) as {
    pulledAt: string;
    scope: string[];
    customers?: Array<Record<string, unknown>>;
    farms?: Array<Record<string, unknown>>;
    farmVisits?: Array<Record<string, unknown>>;
    herdEvents?: Array<Record<string, unknown>>;
    followUps?: Array<Record<string, unknown>>;
    animals?: Array<Record<string, unknown>>;
    appointments?: Array<Record<string, unknown>>;
    serviceRequests?: Array<Record<string, unknown>>;
    consultations?: Array<Record<string, unknown>>;
    surgeries?: Array<Record<string, unknown>>;
    prescriptions?: Array<Record<string, unknown>>;
    vaccinations?: Array<Record<string, unknown>>;
    dewormings?: Array<Record<string, unknown>>;
    products?: Array<Record<string, unknown>>;
    productBatches?: Array<Record<string, unknown>>;
    stockTransactions?: Array<Record<string, unknown>>;
    invoices?: Array<Record<string, unknown>>;
    payments?: Array<Record<string, unknown>>;
    expenses?: Array<Record<string, unknown>>;
  };

  const now = new Date().toISOString();
  const counts: Record<string, number> = {};
  const putRows = async (
    tbl: ReturnType<typeof getTableForEntity>,
    entityType: SyncEntityType | 'products',
    prefix: string,
    rows?: Array<Record<string, unknown>>,
  ) => {
    if (!rows) return;
    const syncedKeys = await tbl.where('syncState').equals('synced').primaryKeys();
    if (syncedKeys.length > 0) await tbl.bulkDelete(syncedKeys);
    if (rows.length > 0) {
      await tbl.bulkPut(
        rows.map((r) => ({
          clientMutationId:
            typeof r['clientMutationId'] === 'string' && r['clientMutationId']
              ? r['clientMutationId']
              : `${prefix}-${String(r['id'])}`,
          serverId: Number(r['id']),
          entityType,
          data: r,
          syncState: 'synced' as const,
          version: Number(r['version'] ?? 1),
          updatedAt: String(r['updatedAt'] ?? r['createdAt'] ?? now),
        })),
      );
    }
    counts[entityType] = rows.length;
  };

  await Promise.all([
    putRows(offlineDb.customers, 'customers', 'srv-cust', data.customers),
    putRows(offlineDb.farms, 'farms', 'srv-farm', data.farms),
    putRows(offlineDb.farmVisits, 'farm_visits', 'srv-fv', data.farmVisits),
    putRows(offlineDb.herdEvents, 'herd_events', 'srv-he', data.herdEvents),
    putRows(offlineDb.followUps, 'follow_ups', 'srv-fu', data.followUps),
    putRows(offlineDb.animals, 'animals', 'srv-anm', data.animals),
    putRows(offlineDb.appointments, 'appointments', 'srv-appt', data.appointments),
    putRows(offlineDb.serviceRequests, 'service_requests', 'srv-sr', data.serviceRequests),
    putRows(offlineDb.consultations, 'consultations', 'srv-cons', data.consultations),
    putRows(offlineDb.surgeries, 'surgeries', 'srv-surg', data.surgeries),
    putRows(offlineDb.prescriptions, 'prescriptions', 'srv-rx', data.prescriptions),
    putRows(offlineDb.vaccinations, 'vaccinations', 'srv-vax', data.vaccinations),
    putRows(offlineDb.dewormings, 'dewormings', 'srv-dwm', data.dewormings),
    putRows(offlineDb.products, 'products', 'pos-prod', data.products),
    putRows(offlineDb.stockTransactions, 'stock_transactions', 'srv-stx', data.stockTransactions),
    putRows(offlineDb.invoices, 'invoices', 'srv-inv', data.invoices),
    putRows(offlineDb.payments, 'payments', 'srv-pay', data.payments),
    putRows(offlineDb.expenses, 'expenses', 'srv-exp', data.expenses),
  ]);

  if (data.productBatches) {
    await offlineDb.productBatches.clear();
    if (data.productBatches.length > 0) {
      await offlineDb.productBatches.bulkPut(
        data.productBatches.map((b) => ({
          clientMutationId: `srv-batch-${String(b['id'])}`,
          serverId: Number(b['id']),
          productId: Number(b['productId']),
          batchNumber: String(b['batchNumber'] ?? ''),
          expiryDate: String(b['expiryDate'] ?? ''),
          quantityRemaining: Number(b['quantityRemaining'] ?? 0),
          purchasePriceUgx: String(b['purchasePriceUgx'] ?? '0'),
          supplierId: b['supplierId'] ? Number(b['supplierId']) : null,
          storageLocation: b['location'] ? String(b['location']) : null,
          syncState: 'synced' as const,
          updatedAt: String(b['updatedAt'] ?? now),
        })),
      );
    }
    counts['product_batches'] = data.productBatches.length;
  }

  await setOfflineMeta('last_pull_at', data.pulledAt);
  await setOfflineMeta('last_pull_scope', JSON.stringify(data.scope));
  return { pulledAt: data.pulledAt, scope: data.scope, counts };
}
