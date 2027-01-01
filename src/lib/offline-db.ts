/**
 * @fileoverview Client-side IndexedDB database (`hope_veterinary_offline_db`, v7)
 * managed via Dexie.js.
 *
 * WARNING: Never change the database name or remove existing store versions (`version(1)`
 * through `version(7)`). Always add a new incremented `.version(N)` block when adding
 * stores or indexes so existing clinic devices upgrade cleanly without losing queued work.
 */
import Dexie, { type Table } from 'dexie';

/** Entity types supported by the offline mutation queue (`syncQueue`). */
export type SyncEntityType =
  | 'service_requests'
  | 'appointments'
  | 'contact_messages'
  | 'customers'
  | 'expenses'
  | 'animals'
  | 'farms'
  | 'consultations'
  | 'prescriptions'
  | 'vaccinations'
  | 'dewormings'
  | 'surgeries'
  | 'stock_transactions'
  | 'invoices'
  | 'sales'
  | 'payments'
  | 'supplier_payments'
  | 'cash_movements'
  | 'farm_visits'
  | 'customer_registrations'
  | 'notification_reads'
  | 'vet_instructions'
  | 'herd_events'
  | 'follow_ups'
  | 'customer_feedback';

/** Server/client policy governing how version or state conflicts are handled during sync. */
export type ConflictPolicy =
  | 'clinical_no_overwrite'
  | 'financial_immutable'
  | 'inventory_ledger'
  | 'appointment_flag'
  | 'standard';

/** A single queued offline mutation waiting to be pushed to the Express backend. */
export interface LocalSyncQueueItem {
  id?: number;
  clientMutationId: string;
  deviceId: string;
  ownerUid?: string;
  entityType: SyncEntityType;
  operation: 'create' | 'update' | 'delete';
  baseVersion?: number;
  dependsOn?: string[];
  conflictPolicy?: ConflictPolicy;
  payload: Record<string, unknown>;
  status: 'pending' | 'syncing' | 'synced' | 'conflict' | 'error';
  retryCount: number;
  errorKind?: 'transient' | 'permanent';
  nextRetryAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
  serverAcknowledgement?: {
    serverId?: number;
    reference?: string;
    acknowledgedAt: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface LocalSyncHistoryItem {
  id?: number;
  clientMutationId: string;
  entityType: SyncEntityType;
  operation: string;
  status: 'applied' | 'duplicate' | 'conflict' | 'error' | 'queued' | 'resolved' | 'file_uploaded';
  message?: string;
  timestamp: string;
}

export interface LocalCachedRecord {
  clientMutationId: string;
  serverId?: number;
  entityType: SyncEntityType | 'products' | 'product_batches' | 'sale_items';
  ownerUid?: string;
  data: Record<string, unknown>;
  syncState: 'synced' | 'pending' | 'conflict';
  version: number;
  updatedAt: string;
}

export interface LocalAuthorizedUser {
  uid: string;
  id: number;
  email: string;
  fullName: string;
  phone: string;
  role: string;
  roleSlug: string;
  roleName: string;
  jobTitle: string;
  isStaff: boolean;
  permissions: string[];
  isActive: boolean;
  deviceId: string;
  sessionExpiresAt: string;
  cachedAt: string;
}

export interface LocalProductBatchRecord {
  clientMutationId: string;
  serverId?: number;
  productId: number;
  batchNumber: string;
  expiryDate: string;
  quantityRemaining: number;
  purchasePriceUgx: string;
  supplierId?: number | null;
  storageLocation?: string | null;
  syncState: 'synced' | 'pending' | 'conflict';
  updatedAt: string;
}

export interface LocalSaleRecord {
  clientMutationId: string;
  serverId?: number;
  invoiceNumber: string;
  customerId?: number | null;
  customerName: string;
  paymentMethod: string;
  totalUgx: number;
  amountPaidUgx: number;
  changeUgx: number;
  cashierName: string;
  isOffline: boolean;
  syncState: 'synced' | 'pending' | 'conflict';
  createdAt: string;
  updatedAt: string;
}

export interface LocalSaleItemRecord {
  clientMutationId: string;
  saleMutationId: string;
  productId: number;
  productName: string;
  batchId?: number | null;
  quantity: number;
  unitPriceUgx: number;
  discountUgx: number;
  lineTotalUgx: number;
  pricingTier: string;
  updatedAt: string;
}

export interface LocalPendingFile {
  fileId: string;
  ownerUid?: string;
  entityType: 'animals' | 'patient_attachments' | 'service_requests' | 'appointments';
  entityServerId?: number | null;
  entityMutationId?: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  status: 'pending' | 'uploading' | 'uploaded' | 'error';
  retryCount: number;
  lastError?: string;
  uploadedUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalDashboardCache {
  key: string;
  payload: unknown;
  cachedAt: string;
}

export interface LocalOfflineMeta {
  key: string;
  value: string;
  updatedAt: string;
}

export interface LocalNotificationRecord {
  key: string; // `${ownerUid}:${id}` or `${ownerUid}:queued:${clientMutationId}`
  ownerUid: string;
  serverId?: number;
  clientMutationId?: string;
  category: string;
  severity: 'info' | 'warning' | 'urgent';
  title: string;
  previewText: string;
  body: string;
  isConfidentialClinical: boolean;
  actionModule?: string | null;
  createdByName?: string | null;
  isRead: boolean;
  readAt?: string | null;
  syncState: 'synced' | 'pending' | 'failed';
  deliveriesJson?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LocalNotificationPrefsRecord {
  ownerUid: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  hideClinicalPreviews: boolean;
  mutedCategories: string[];
  updatedAt: string;
}

/**
 * Dexie schema definition for the offline mirror, sync queue, pending binary blobs,
 * user-isolated customer cache, and offline authentication metadata.
 */
export class HopeVetOfflineDB extends Dexie {
  authorizedUsers!: Table<LocalAuthorizedUser, string>;
  syncQueue!: Table<LocalSyncQueueItem, number>;
  syncHistory!: Table<LocalSyncHistoryItem, number>;
  customers!: Table<LocalCachedRecord, string>;
  farms!: Table<LocalCachedRecord, string>;
  animals!: Table<LocalCachedRecord, string>;
  appointments!: Table<LocalCachedRecord, string>;
  consultations!: Table<LocalCachedRecord, string>;
  prescriptions!: Table<LocalCachedRecord, string>;
  vaccinations!: Table<LocalCachedRecord, string>;
  dewormings!: Table<LocalCachedRecord, string>;
  surgeries!: Table<LocalCachedRecord, string>;
  products!: Table<LocalCachedRecord, string>;
  productBatches!: Table<LocalProductBatchRecord, string>;
  stockTransactions!: Table<LocalCachedRecord, string>;
  sales!: Table<LocalSaleRecord, string>;
  saleItems!: Table<LocalSaleItemRecord, string>;
  invoices!: Table<LocalCachedRecord, string>;
  payments!: Table<LocalCachedRecord, string>;
  cashMovements!: Table<LocalCachedRecord, string>;
  expenses!: Table<LocalCachedRecord, string>;
  farmVisits!: Table<LocalCachedRecord, string>;
  serviceRequests!: Table<LocalCachedRecord, string>;
  contactMessages!: Table<LocalCachedRecord, string>;
  pendingFiles!: Table<LocalPendingFile, string>;
  dashboardCache!: Table<LocalDashboardCache, string>;
  customerCache!: Table<LocalDashboardCache, string>;
  customerRegistrations!: Table<LocalCachedRecord, string>;
  notifications!: Table<LocalNotificationRecord, string>;
  notificationPreferences!: Table<LocalNotificationPrefsRecord, string>;
  herdEvents!: Table<LocalCachedRecord, string>;
  followUps!: Table<LocalCachedRecord, string>;
  customerFeedback!: Table<LocalCachedRecord, string>;
  offlineMeta!: Table<LocalOfflineMeta, string>;

  constructor() {
    super('hope_veterinary_offline_db');
    this.version(1).stores({
      syncQueue: '++id, &clientMutationId, entityType, status, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
    });
    this.version(2).stores({
      syncQueue: '++id, &clientMutationId, entityType, status, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
    });
    this.version(3).stores({
      syncQueue: '++id, &clientMutationId, entityType, status, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      dashboardCache: '&key, cachedAt',
    });
    this.version(4).stores({
      syncQueue: '++id, &clientMutationId, entityType, status, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      dewormings: '&clientMutationId, serverId, syncState, updatedAt',
      surgeries: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      dashboardCache: '&key, cachedAt',
    });
    this.version(5).stores({
      syncQueue: '++id, &clientMutationId, entityType, status, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      dewormings: '&clientMutationId, serverId, syncState, updatedAt',
      surgeries: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      payments: '&clientMutationId, serverId, syncState, updatedAt',
      cashMovements: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      dashboardCache: '&key, cachedAt',
    });
    this.version(6).stores({
      syncQueue: '++id, &clientMutationId, entityType, status, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      dewormings: '&clientMutationId, serverId, syncState, updatedAt',
      surgeries: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      payments: '&clientMutationId, serverId, syncState, updatedAt',
      cashMovements: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      dashboardCache: '&key, cachedAt',
      customerCache: '&key, cachedAt',
    });
    this.version(7).stores({
      authorizedUsers: '&uid, email, roleSlug, cachedAt',
      syncQueue: '++id, &clientMutationId, ownerUid, entityType, status, nextRetryAt, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      dewormings: '&clientMutationId, serverId, syncState, updatedAt',
      surgeries: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      productBatches: '&clientMutationId, serverId, productId, expiryDate, syncState',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      sales: '&clientMutationId, serverId, invoiceNumber, syncState, createdAt',
      saleItems: '&clientMutationId, saleMutationId, productId, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      payments: '&clientMutationId, serverId, syncState, updatedAt',
      cashMovements: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      pendingFiles: '&fileId, ownerUid, entityType, entityMutationId, status, createdAt',
      dashboardCache: '&key, cachedAt',
      customerCache: '&key, cachedAt',
      offlineMeta: '&key, updatedAt',
    });
    this.version(8).stores({
      authorizedUsers: '&uid, email, roleSlug, cachedAt',
      syncQueue: '++id, &clientMutationId, ownerUid, entityType, status, nextRetryAt, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      dewormings: '&clientMutationId, serverId, syncState, updatedAt',
      surgeries: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      productBatches: '&clientMutationId, serverId, productId, expiryDate, syncState',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      sales: '&clientMutationId, serverId, invoiceNumber, syncState, createdAt',
      saleItems: '&clientMutationId, saleMutationId, productId, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      payments: '&clientMutationId, serverId, syncState, updatedAt',
      cashMovements: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      pendingFiles: '&fileId, ownerUid, entityType, entityMutationId, status, createdAt',
      dashboardCache: '&key, cachedAt',
      customerCache: '&key, cachedAt',
      customerRegistrations: '&clientMutationId, serverId, syncState, updatedAt',
      offlineMeta: '&key, updatedAt',
    });
    this.version(9).stores({
      authorizedUsers: '&uid, email, roleSlug, cachedAt',
      syncQueue: '++id, &clientMutationId, ownerUid, entityType, status, nextRetryAt, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      dewormings: '&clientMutationId, serverId, syncState, updatedAt',
      surgeries: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      productBatches: '&clientMutationId, serverId, productId, expiryDate, syncState',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      sales: '&clientMutationId, serverId, invoiceNumber, syncState, createdAt',
      saleItems: '&clientMutationId, saleMutationId, productId, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      payments: '&clientMutationId, serverId, syncState, updatedAt',
      cashMovements: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      pendingFiles: '&fileId, ownerUid, entityType, entityMutationId, status, createdAt',
      dashboardCache: '&key, cachedAt',
      customerCache: '&key, cachedAt',
      customerRegistrations: '&clientMutationId, serverId, syncState, updatedAt',
      notifications: '&key, ownerUid, serverId, category, isRead, syncState, createdAt',
      notificationPreferences: '&ownerUid, updatedAt',
      offlineMeta: '&key, updatedAt',
    });
    this.version(10).stores({
      authorizedUsers: '&uid, email, roleSlug, cachedAt',
      syncQueue: '++id, &clientMutationId, ownerUid, entityType, status, nextRetryAt, createdAt',
      syncHistory: '++id, clientMutationId, entityType, status, timestamp',
      customers: '&clientMutationId, serverId, syncState, updatedAt',
      farms: '&clientMutationId, serverId, syncState, updatedAt',
      animals: '&clientMutationId, serverId, syncState, updatedAt',
      appointments: '&clientMutationId, serverId, syncState, updatedAt',
      consultations: '&clientMutationId, serverId, syncState, updatedAt',
      prescriptions: '&clientMutationId, serverId, syncState, updatedAt',
      vaccinations: '&clientMutationId, serverId, syncState, updatedAt',
      dewormings: '&clientMutationId, serverId, syncState, updatedAt',
      surgeries: '&clientMutationId, serverId, syncState, updatedAt',
      products: '&clientMutationId, serverId, syncState, updatedAt',
      productBatches: '&clientMutationId, serverId, productId, expiryDate, syncState',
      stockTransactions: '&clientMutationId, serverId, syncState, updatedAt',
      sales: '&clientMutationId, serverId, invoiceNumber, syncState, createdAt',
      saleItems: '&clientMutationId, saleMutationId, productId, updatedAt',
      invoices: '&clientMutationId, serverId, syncState, updatedAt',
      payments: '&clientMutationId, serverId, syncState, updatedAt',
      cashMovements: '&clientMutationId, serverId, syncState, updatedAt',
      expenses: '&clientMutationId, serverId, syncState, updatedAt',
      farmVisits: '&clientMutationId, serverId, syncState, updatedAt',
      serviceRequests: '&clientMutationId, serverId, syncState, updatedAt',
      contactMessages: '&clientMutationId, serverId, syncState, updatedAt',
      pendingFiles: '&fileId, ownerUid, entityType, entityMutationId, status, createdAt',
      dashboardCache: '&key, cachedAt',
      customerCache: '&key, cachedAt',
      customerRegistrations: '&clientMutationId, serverId, syncState, updatedAt',
      notifications: '&key, ownerUid, serverId, category, isRead, syncState, createdAt',
      notificationPreferences: '&ownerUid, updatedAt',
      herdEvents: '&clientMutationId, serverId, syncState, updatedAt',
      followUps: '&clientMutationId, serverId, syncState, updatedAt',
      customerFeedback: '&clientMutationId, serverId, syncState, updatedAt',
      offlineMeta: '&key, updatedAt',
    });
  }
}

export const offlineDb = new HopeVetOfflineDB();

const DEVICE_ID_KEY = 'hope_vet_device_id';

/**
 * Returns a persistent anonymous device identifier stored in `localStorage`.
 * Sent in `X-Device-Id` headers and stored with offline mutations so administrators
 * can identify, trust, or block individual staff devices and trace sync logs.
 */
export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dev-${crypto.randomUUID().slice(0, 12)}`
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return 'web-client';
  }
}

export async function setOfflineMeta(key: string, value: string): Promise<void> {
  await offlineDb.offlineMeta.put({
    key,
    value,
    updatedAt: new Date().toISOString(),
  });
}

export async function getOfflineMeta(key: string): Promise<string | null> {
  const row = await offlineDb.offlineMeta.get(key);
  return row ? row.value : null;
}

/**
 * Clears sensitive cached clinical, customer, pharmacy, and auth records on sign-out
 * or remote session revocation.
 *
 * CRITICAL: When `preservePendingQueue` is `true` (default), records with
 * `syncState !== 'synced'` and all pending/error/conflict queue items are preserved
 * so field work performed offline is never silently wiped.
 */
export async function clearSensitiveOfflineCache(options?: {
  preservePendingQueue?: boolean;
  uid?: string;
}): Promise<{ keptPendingCount: number }> {
  const preservePending = options?.preservePendingQueue !== false;
  const pendingCount = await offlineDb.syncQueue
    .where('status')
    .anyOf(['pending', 'error', 'conflict'])
    .count();

  await offlineDb.transaction(
    'rw',
    [
      offlineDb.customers,
      offlineDb.farms,
      offlineDb.animals,
      offlineDb.appointments,
      offlineDb.consultations,
      offlineDb.prescriptions,
      offlineDb.vaccinations,
      offlineDb.dewormings,
      offlineDb.surgeries,
      offlineDb.products,
      offlineDb.productBatches,
      offlineDb.stockTransactions,
      offlineDb.sales,
      offlineDb.saleItems,
      offlineDb.invoices,
      offlineDb.payments,
      offlineDb.cashMovements,
      offlineDb.expenses,
      offlineDb.farmVisits,
      offlineDb.customerRegistrations,
      offlineDb.dashboardCache,
      offlineDb.customerCache,
      offlineDb.notifications,
      offlineDb.notificationPreferences,
      offlineDb.herdEvents,
      offlineDb.followUps,
      offlineDb.customerFeedback,
      offlineDb.authorizedUsers,
    ],
    async () => {
      // If pending queue exists, keep pending local entity copies so field work is not silently wiped
      const wipeTable = async (tbl: Table<LocalCachedRecord, string>) => {
        if (preservePending && pendingCount > 0) {
          const syncedKeys = await tbl.where('syncState').equals('synced').primaryKeys();
          if (syncedKeys.length > 0) await tbl.bulkDelete(syncedKeys);
        } else {
          await tbl.clear();
        }
      };
      await Promise.all([
        wipeTable(offlineDb.customers),
        wipeTable(offlineDb.farms),
        wipeTable(offlineDb.animals),
        wipeTable(offlineDb.appointments),
        wipeTable(offlineDb.consultations),
        wipeTable(offlineDb.prescriptions),
        wipeTable(offlineDb.vaccinations),
        wipeTable(offlineDb.dewormings),
        wipeTable(offlineDb.surgeries),
        wipeTable(offlineDb.products),
        wipeTable(offlineDb.stockTransactions),
        wipeTable(offlineDb.invoices),
        wipeTable(offlineDb.payments),
        wipeTable(offlineDb.cashMovements),
        wipeTable(offlineDb.expenses),
        wipeTable(offlineDb.farmVisits),
        wipeTable(offlineDb.herdEvents),
        wipeTable(offlineDb.followUps),
        wipeTable(offlineDb.customerFeedback),
        wipeTable(offlineDb.customerRegistrations),
        offlineDb.productBatches.clear(),
        preservePending && pendingCount > 0
          ? offlineDb.sales.where('syncState').equals('synced').delete()
          : offlineDb.sales.clear(),
        preservePending && pendingCount > 0 ? Promise.resolve(0) : offlineDb.saleItems.clear(),
        offlineDb.dashboardCache.clear(),
        offlineDb.customerCache.clear(),
        options?.uid
          ? offlineDb.notifications.where('ownerUid').equals(options.uid).delete()
          : offlineDb.notifications.clear(),
        options?.uid
          ? offlineDb.notificationPreferences.delete(options.uid)
          : offlineDb.notificationPreferences.clear(),
        options?.uid
          ? offlineDb.authorizedUsers.delete(options.uid)
          : offlineDb.authorizedUsers.clear(),
      ]);
    },
  );

  if (!preservePending) {
    await offlineDb.syncQueue.clear();
    await offlineDb.pendingFiles.clear();
  }

  return { keptPendingCount: preservePending ? pendingCount : 0 };
}

/**
 * Enforces local data retention on clinic devices so synced history and logs
 * are not kept longer than operationally necessary.
 * Never deletes pending, error, or conflicted records.
 */
export async function pruneOldOfflineRecords(options?: {
  syncedQueueDays?: number;
  historyDays?: number;
}): Promise<{ prunedQueue: number; prunedHistory: number }> {
  const queueDays = options?.syncedQueueDays ?? 7;
  const historyDays = options?.historyDays ?? 30;
  const queueCutoff = new Date(Date.now() - queueDays * 86_400_000).toISOString();
  const historyCutoff = new Date(Date.now() - historyDays * 86_400_000).toISOString();

  const oldSynced = await offlineDb.syncQueue
    .where('status')
    .equals('synced')
    .filter((item) => item.updatedAt < queueCutoff)
    .primaryKeys();
  if (oldSynced.length > 0) {
    await offlineDb.syncQueue.bulkDelete(oldSynced);
  }

  const oldHistory = await offlineDb.syncHistory
    .where('timestamp')
    .below(historyCutoff)
    .primaryKeys();
  if (oldHistory.length > 0) {
    await offlineDb.syncHistory.bulkDelete(oldHistory);
  }

  return { prunedQueue: oldSynced.length, prunedHistory: oldHistory.length };
}
