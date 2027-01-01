/**
 * @fileoverview Shared TypeScript domain interfaces, status types, UI label maps, and
 * constant lookup arrays consumed across both the React frontend and Express backend.
 *
 * Covers: roles & RBAC, appointments & contact messages, public catalog/CMS/portfolio,
 * clinical records & patient profiles, pharmacy/batches/POS/suppliers, financial ledgers
 * & reports (12 revenue streams), and customer portal bundles.
 */
export type AppRole =
  | 'admin'
  | 'veterinarian'
  | 'pharmacist'
  | 'receptionist'
  | 'field_officer'
  | 'customer';

export const ROLE_LABELS: Record<AppRole, string> = {
  admin: 'Administrator',
  veterinarian: 'Veterinarian',
  pharmacist: 'Pharmacist',
  receptionist: 'Receptionist',
  field_officer: 'Field Officer',
  customer: 'Customer',
};

export interface FoundationSummary {
  customers: number;
  farms: number;
  animals: number;
  products: number;
  consultations: number;
  vaccinations: number;
  farmVisits: number;
  invoices: number;
  expenses: number;
  serviceRequests: number;
  appointments?: number;
  syncLogs: number;
}

export type AppointmentStatus =
  | 'pending'
  | 'approved'
  | 'confirmed'
  | 'rescheduled'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'declined'
  | 'no_show';

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  confirmed: 'Confirmed',
  rescheduled: 'Rescheduled',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  declined: 'Declined',
  no_show: 'Missed / No-show',
};

export type ServiceRequestStatus =
  | 'pending'
  | 'accepted'
  | 'scheduled'
  | 'completed'
  | 'declined'
  | 'cancelled';

export const SERVICE_REQUEST_STATUS_LABELS: Record<ServiceRequestStatus, string> = {
  pending: 'Pending review',
  accepted: 'Accepted',
  scheduled: 'Scheduled',
  completed: 'Completed',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

export const APPOINTMENT_TIME_SLOTS = [
  { value: '08:00', label: '08:00 AM' },
  { value: '09:00', label: '09:00 AM' },
  { value: '10:00', label: '10:00 AM' },
  { value: '11:00', label: '11:00 AM' },
  { value: '12:00', label: '12:00 PM' },
  { value: '14:00', label: '02:00 PM' },
  { value: '15:00', label: '03:00 PM' },
  { value: '16:00', label: '04:00 PM' },
  { value: '17:00', label: '05:00 PM' },
] as const;

export interface AppointmentRow {
  id: number;
  bookingRef: string;
  clientMutationId: string | null;
  customerId?: number | null;
  customerName: string;
  phone: string;
  email: string | null;
  animalName: string;
  animalSpecies: string;
  breed: string | null;
  animalAge: string | null;
  serviceType: string;
  appointmentDate: string;
  appointmentTime: string;
  location: string;
  description: string;
  additionalInfo: string | null;
  photoUrl?: string | null;
  status: AppointmentStatus;
  staffNotes: string | null;
  declineReason?: string | null;
  assignedUserId?: number | null;
  assignedToName?: string | null;
  arrivedAt?: string | null;
  completedAt?: string | null;
  hasConflict?: boolean;
  conflictNote?: string | null;
  confirmedAt: string | null;
  confirmedByUserId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContactMessageRow {
  id: number;
  clientMutationId: string | null;
  fullName: string;
  phone: string;
  email: string | null;
  subject: string;
  message: string;
  status: 'new' | 'read' | 'replied';
  createdAt: string;
}

export interface ServiceRequestRow {
  id: number;
  bookingRef?: string | null;
  clientMutationId: string | null;
  requestKind?: string;
  fullName: string;
  phone: string;
  email?: string | null;
  location: string;
  animalName?: string | null;
  animalType: string;
  animalCount?: number;
  serviceType: string;
  urgency?: string;
  preferredContactMethod?: string;
  preferredDate: string | null;
  notes: string | null;
  staffNotes?: string | null;
  declineReason?: string | null;
  assignedUserId?: number | null;
  assignedToName?: string | null;
  respondedAt?: string | null;
  photoUrl?: string | null;
  status: ServiceRequestStatus;
  createdAt: string;
  updatedAt?: string;
}

export interface PublicProduct {
  id: number;
  sku: string;
  name: string;
  category: string;
  description: string;
  imageUrl: string | null;
  unit: string;
  sellPriceUgx: string | null;
  priceApproved: boolean;
  stockQty: number;
  requiresPrescription: boolean;
  expiryDate?: string | null;
  isActive?: boolean;
}

export interface AdminProductRow extends PublicProduct {
  barcode: string | null;
  costPriceUgx: string;
  wholesalePriceUgx: string;
  reorderLevel: number;
  batchNumber: string | null;
  isActive: boolean;
}

export interface BlogPostRow {
  id: number;
  slug: string;
  title: string;
  excerpt: string;
  seoDescription: string;
  content: string;
  category: string;
  coverImageUrl: string | null;
  authorName: string;
  isPublished: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ServicePageContent {
  id?: number;
  slug: string;
  title: string;
  category: string;
  summary: string;
  description: string;
  animalsCovered: string;
  whatToExpect: string[];
  whenToSeekHelp: string[];
  imageUrl: string;
  relatedSlugs: string[];
  isPublished: boolean;
  sortOrder: number;
}

export interface TestimonialRow {
  id: number;
  clientName: string;
  roleOrLocation: string;
  animalOrService: string;
  quote: string;
  isApproved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicSiteSettings {
  openingHours: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  xUrl: string | null;
  linkedinUrl: string | null;
  doctorPortraitUrl: string | null;
  doctorBioOverride: string | null;
  doctorDesignation?: string | null;
  doctorIntro?: string | null;
}

export interface PortfolioEducationRow {
  id: number;
  institution: string;
  qualification: string;
  course: string;
  completionYear: string;
  certificates: string;
  entryType: 'education' | 'training' | 'workshop';
  notes: string;
  isPublished: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioExperienceRow {
  id: number;
  organization: string;
  jobTitle: string;
  responsibilities: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  achievements: string;
  isPublished: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioPracticeAreaRow {
  id: number;
  title: string;
  description: string;
  isPublished: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioCaseRow {
  id: number;
  title: string;
  species: string;
  presentingConcern: string;
  examinationSummary: string;
  treatmentApproach: string;
  outcome: string;
  photoUrls: string[];
  caseDate: string;
  customerConsent: boolean;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioGalleryRow {
  id: number;
  title: string;
  category: 'examination' | 'consultation' | 'farm_visit' | 'livestock' | 'poultry' | 'activity';
  caption: string;
  imageUrl: string;
  takenDate: string;
  isPublished: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicPortfolioBundle {
  education: PortfolioEducationRow[];
  experience: PortfolioExperienceRow[];
  practiceAreas: PortfolioPracticeAreaRow[];
  cases: PortfolioCaseRow[];
  gallery: PortfolioGalleryRow[];
}

export interface RbacRoleRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  isSystem: boolean;
  isStaff: boolean;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StaffMemberRow {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  role: AppRole;
  roleSlug: string;
  roleName: string;
  jobTitle: string;
  isActive: boolean;
  isStaff: boolean;
  lastLoginAt: string | null;
  deactivatedAt: string | null;
  createdAt: string;
}

export interface UserSessionRow {
  id: number;
  userId: number;
  userEmail?: string;
  userName?: string;
  deviceId: string;
  deviceLabel: string;
  userAgent: string;
  ipAddress: string;
  isRevoked: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface UserDeviceRow {
  id: number;
  userId: number;
  userEmail?: string;
  userName?: string;
  deviceId: string;
  deviceLabel: string;
  platform: string;
  browser: string;
  isTrusted: boolean;
  isBlocked: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface DashboardMetrics {
  totalAnimals: number | null;
  todaysAppointments: number | null;
  upcomingAppointments?: number | null;
  pendingAppointments: number | null;
  completedConsultations: number | null;
  todaysConsultations?: number | null;
  onCallRequests: number | null;
  vaccinationsDue: number | null;
  dewormingsDue?: number | null;
  followUpsDue?: number | null;
  pendingLabOrders?: number | null;
  activeHospitalisations?: number | null;
  upcomingSurgeries?: number | null;
  pendingCustomerApprovals?: number | null;
  unreadEnquiries?: number | null;
  totalCustomers?: number | null;
  shopSalesCount: number | null;
  shopSalesTotalUgx: number | null;
  dailyRevenueUgx: number | null;
  monthlyRevenueUgx: number | null;
  monthlyExpensesUgx?: number | null;
  outstandingInvoicesCount: number | null;
  outstandingInvoicesTotalUgx: number | null;
  lowStockProducts: number | null;
  expiringMedicines: number | null;
  pendingPrescriptions: number | null;
}

export interface DashboardTransactionItem {
  id: string;
  kind: 'invoice' | 'expense' | 'stock';
  title: string;
  subtitle: string;
  amountUgx: number | null;
  status: string;
  date: string;
}

export interface StaffActivityItem {
  id: number;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  createdAt: string;
}

export interface PortalNotification {
  id: string;
  severity: 'info' | 'warning' | 'urgent';
  title: string;
  description: string;
  module: string;
  count: number;
}

export interface DashboardAppointmentItem {
  id: number;
  bookingRef: string;
  customerName: string;
  phone: string;
  animalName: string;
  animalSpecies: string;
  serviceType: string;
  appointmentDate: string;
  appointmentTime: string;
  status: string;
  staffNotes: string | null;
}

export interface DashboardOnCallItem {
  id: number;
  referenceNumber: string;
  customerName: string;
  phone: string;
  location: string;
  animalType: string;
  animalName?: string | null;
  animalCount?: number | null;
  preferredContactMethod?: string | null;
  photoUrl?: string | null;
  assignedToName?: string | null;
  issueSummary: string;
  status: string;
  urgency?: string | null;
  preferredDate: string | null;
  createdAt: string;
}

export interface DashboardEnquiryItem {
  id: number;
  senderName: string;
  phone: string;
  email: string | null;
  subject: string;
  message: string;
  status: string;
  createdAt: string;
}

export interface DashboardPendingApprovalItem {
  id: number;
  fullName: string;
  phone: string;
  location: string;
  approvalStatus: string;
  registrationSource: string;
  createdAt: string;
}

export interface DashboardConsultationItem {
  id: number;
  animalId: number;
  animalName: string;
  visitDate: string;
  presentingComplaint: string;
  diagnosis: string | null;
  status: string;
  followUpDate: string | null;
}

export interface DashboardFollowUpItem {
  id: number;
  animalId: number;
  animalName: string;
  dueDate: string;
  reason: string;
  status: string;
}

export interface DashboardDewormingItem {
  id: number;
  animalId: number;
  animalName: string;
  productName: string;
  nextDueDate: string;
}

export interface DashboardHospitalisationItem {
  id: number;
  animalId: number;
  animalName: string;
  wardOrCage: string;
  reason: string;
  admissionDate: string;
  monitoringNotes: string | null;
}

export interface DashboardSurgeryItem {
  id: number;
  animalId: number;
  animalName: string;
  procedureName: string;
  surgeryDate: string;
  surgeonName: string;
  status: string;
}

export interface DashboardLabOrderItem {
  id: number;
  animalId: number | null;
  patientName: string;
  testType: string;
  sampleType: string;
  status: string;
  orderedDate: string;
}

export interface DashboardPrescriptionItem {
  id: number;
  animalId: number;
  animalName: string;
  medicationName: string;
  dosage: string;
  frequency: string;
  duration: string;
  status: string;
  createdAt: string;
}

export interface DashboardPharmacySummary {
  activeProductsCount: number;
  expiredCount: number;
  suppliersCount: number;
  pendingPurchasesCount: number;
  returnsCount: number;
  dailySalesCount: number;
  dailySalesTotalUgx: number | null;
}

export interface DashboardAdminSummary {
  totalStaffCount: number;
  activeStaffCount: number;
  rolesCount: number;
  activeSessionsCount: number;
  syncLogsCount: number;
  lastSyncAt: string | null;
  servicesCount: number;
  auditLogsCount: number;
}

export interface DashboardBundle {
  generatedAt: string;
  roleSlug?: string;
  metrics: DashboardMetrics;
  recentTransactions: DashboardTransactionItem[];
  recentActivity: StaffActivityItem[];
  lowStockList: Array<{ id: number; name: string; sku: string; stockQty: number; reorderLevel: number }>;
  expiringList: Array<{ id: number; name: string; sku: string; expiryDate: string; stockQty: number }>;
  upcomingVaccinations: Array<{ id: number; animalId?: number; animalName: string; vaccineName: string; nextDueDate: string }>;
  upcomingDewormingsList?: DashboardDewormingItem[];
  todaysAppointmentsList?: DashboardAppointmentItem[];
  upcomingAppointmentsList?: DashboardAppointmentItem[];
  pendingOnCallList?: DashboardOnCallItem[];
  unreadEnquiriesList?: DashboardEnquiryItem[];
  pendingCustomerApprovalsList?: DashboardPendingApprovalItem[];
  todaysConsultationsList?: DashboardConsultationItem[];
  recentConsultationsList?: DashboardConsultationItem[];
  followUpsList?: DashboardFollowUpItem[];
  activeHospitalisationsList?: DashboardHospitalisationItem[];
  upcomingSurgeriesList?: DashboardSurgeryItem[];
  pendingLabOrdersList?: DashboardLabOrderItem[];
  pendingRxList?: DashboardPrescriptionItem[];
  pharmacySummary?: DashboardPharmacySummary | null;
  adminSummary?: DashboardAdminSummary | null;
}

export interface SupplierRow {
  id: number;
  name: string;
  contactPerson: string;
  phone: string;
  email: string | null;
  location: string;
  category: string;
  creditTerms?: string;
  balanceUgx?: string;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface PurchaseRow {
  id: number;
  supplierId: number | null;
  supplierName?: string | null;
  referenceNumber: string;
  grnNumber?: string | null;
  supplierInvoiceNumber?: string | null;
  purchaseDate: string;
  receivedDate?: string | null;
  totalUgx: string;
  amountPaidUgx?: string;
  paymentStatus?: string;
  status: string;
  notes: string | null;
  createdAt: string;
}

export interface LabOrderRow {
  id: number;
  animalId: number | null;
  consultationId?: number | null;
  patientName: string;
  category?: string;
  testType: string;
  sampleType: string;
  status: string;
  resultSummary: string | null;
  attachmentUrl?: string | null;
  verifiedByUserId?: number | null;
  verifiedByName?: string | null;
  verifiedAt?: string | null;
  orderedDate: string;
  completedDate: string | null;
  createdAt: string;
}

export interface SpeciesConfigRow {
  id: number;
  name: string;
  isSystem: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface CustomerOptionRow {
  id: number;
  fullName: string;
  phone: string;
  location: string;
}

export interface FarmOptionRow {
  id: number;
  customerId: number;
  farmName: string;
  location: string;
  primarySpecies: string;
}

export interface AnimalPatientRow {
  id: number;
  animalCode: string | null;
  clientMutationId: string | null;
  customerId: number;
  customerName?: string | null;
  customerPhone?: string | null;
  farmId: number | null;
  farmName?: string | null;
  tagOrName: string;
  species: string;
  breed: string | null;
  sex: string;
  dateOfBirth: string | null;
  estimatedAge: string | null;
  weightKg: string | null;
  colorOrMarkings: string | null;
  identificationMarks: string | null;
  microchipOrTag: string | null;
  photoUrl: string | null;
  registrationDate: string | null;
  isGroupOrFlock: boolean;
  headCount: number;
  status: string;
  allergies?: string | null;
  medicalWarnings?: string | null;
  medicalHistorySummary?: string | null;
  notes: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConsultationRow {
  id: number;
  clientMutationId: string | null;
  animalId: number;
  animalName?: string | null;
  animalCode?: string | null;
  animalSpecies?: string | null;
  attendingUserId: number | null;
  attendingVetName?: string | null;
  visitDate: string;
  presentingComplaint: string;
  symptoms?: string | null;
  medicalHistory: string | null;
  clinicalFindings: string | null;
  temperatureC: string | null;
  pulseBpm: string | null;
  respiratoryRateRpm: string | null;
  weightKg: string | null;
  otherObservations: string | null;
  diagnosis: string | null;
  treatmentPlan: string | null;
  followUpDate: string | null;
  followUpRecommendations: string | null;
  doctorNotes: string | null;
  status: 'draft' | 'signed' | 'completed';
  signedAt: string | null;
  signedByName: string | null;
  consultationFeeUgx: string;
  invoiceId?: number | null;
  invoiceNumber?: string | null;
  invoiceStatus?: string | null;
  invoiceTotalUgx?: string | null;
  invoicePaidUgx?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface PrescriptionRow {
  id: number;
  clientMutationId: string | null;
  consultationId: number;
  animalId: number;
  animalName?: string | null;
  animalCode?: string | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  ownerLocation?: string | null;
  productId: number | null;
  productName?: string | null;
  productStockQty?: number | null;
  productRequiresPrescription?: boolean | null;
  medicationName: string;
  strength: string | null;
  dosage: string;
  route: string | null;
  frequency: string;
  duration: string;
  quantity: number;
  dispensedQty?: number;
  batchId?: number | null;
  batchNumber?: string | null;
  expiryDate?: string | null;
  withdrawalPeriod: string | null;
  instructions: string | null;
  parentPrescriptionId: number | null;
  amendmentReason: string | null;
  prescriptionDate?: string | null;
  prescribedByUserId?: number | null;
  prescribedByName?: string | null;
  requiresVetAuth?: boolean;
  authorizedByUserId?: number | null;
  authorizedByName?: string | null;
  authorizedAt?: string | null;
  status: 'pending' | 'dispensed' | 'amended' | 'cancelled';
  dispensedByName?: string | null;
  dispensedAt: string | null;
  version: number;
  createdAt: string;
}

export interface VaccinationRow {
  id: number;
  clientMutationId: string | null;
  animalId: number;
  animalName?: string | null;
  animalCode?: string | null;
  animalSpecies?: string | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  productId: number | null;
  vaccineName: string;
  batchNumber: string | null;
  dateAdministered: string;
  nextDueDate: string | null;
  administeredByUserId: number | null;
  administeredByName: string | null;
  notes: string | null;
  createdAt: string;
}

export interface DewormingRow {
  id: number;
  clientMutationId: string | null;
  animalId: number;
  animalName?: string | null;
  animalCode?: string | null;
  animalSpecies?: string | null;
  ownerPhone?: string | null;
  productId: number | null;
  productName: string;
  batchNumber: string | null;
  dateAdministered: string;
  nextDueDate: string | null;
  administeredByUserId: number | null;
  administeredByName: string | null;
  notes: string | null;
  createdAt: string;
}

export interface SurgeryRow {
  id: number;
  clientMutationId: string | null;
  animalId: number;
  animalName?: string | null;
  animalCode?: string | null;
  consultationId: number | null;
  procedureName: string;
  surgeryDate: string;
  surgeonName: string;
  anaesthesiaNotes: string | null;
  preOpNotes: string | null;
  postOpNotes: string | null;
  outcome: string | null;
  status: 'scheduled' | 'completed' | 'cancelled';
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface HospitalisationRow {
  id: number;
  animalId: number;
  animalName?: string | null;
  animalCode?: string | null;
  admissionDate: string;
  wardOrCage: string;
  reason: string;
  status: 'admitted' | 'discharged';
  monitoringNotes: string | null;
  treatmentSummary: string | null;
  dischargeDate: string | null;
  dischargeInstructions: string | null;
  admittedByName: string | null;
  dischargedByName: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface PatientAttachmentRow {
  id: number;
  animalId: number;
  category: 'photo' | 'lab' | 'xray' | 'document' | 'consent' | 'other';
  title: string;
  fileUrl: string;
  notes: string | null;
  uploadedByName: string | null;
  createdAt: string;
}

export interface FollowUpVisitRow {
  id: number;
  animalId: number;
  consultationId: number | null;
  dueDate: string;
  reason: string;
  status: 'scheduled' | 'completed' | 'missed' | 'cancelled';
  notes: string | null;
  createdAt: string;
}

export interface ClinicalAuditLogRow {
  id: number;
  entityType: string;
  entityId: number;
  animalId: number | null;
  action: string;
  previousSnapshot: Record<string, unknown> | null;
  newSnapshot: Record<string, unknown> | null;
  reason: string | null;
  actorUserId: number | null;
  actorName: string;
  actorRole: string;
  createdAt: string;
}

export interface AnimalProfileBundle {
  animal: AnimalPatientRow;
  owner: CustomerOptionRow | null;
  farm: FarmOptionRow | null;
  consultations: ConsultationRow[];
  prescriptions: PrescriptionRow[];
  vaccinations: VaccinationRow[];
  dewormings: DewormingRow[];
  labOrders: LabOrderRow[];
  surgeries: SurgeryRow[];
  hospitalisations: HospitalisationRow[];
  attachments: PatientAttachmentRow[];
  followUpVisits: FollowUpVisitRow[];
  auditLogs?: ClinicalAuditLogRow[];
}

// --- Phase 8: Pharmacy, Shop, POS & Stock Types ---
export interface ProductCategoryRow {
  id: number;
  slug: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface ProductBatchRow {
  id: number;
  productId: number;
  productName?: string | null;
  productSku?: string | null;
  productCategory?: string | null;
  supplierId: number | null;
  supplierName?: string | null;
  batchNumber: string;
  manufacturingDate: string | null;
  expiryDate: string;
  purchasePriceUgx: string;
  quantityReceived: number;
  quantityRemaining: number;
  location: string;
  isActive: boolean;
  isExpired?: boolean;
  isNearExpiry?: boolean;
  daysToExpiry?: number;
  createdAt: string;
}

export interface StockMovementRow {
  id: number;
  productId: number;
  productName?: string | null;
  productSku?: string | null;
  batchId: number | null;
  batchNumber?: string | null;
  transactionType:
    | 'purchase'
    | 'sale'
    | 'dispensed'
    | 'adjustment'
    | 'expired'
    | 'return'
    | 'transfer'
    | 'damaged'
    | 'stocktake';
  quantityChange: number;
  balanceAfter: number | null;
  unitCostUgx: string | null;
  fromLocation: string | null;
  toLocation: string | null;
  reason: string | null;
  reference: string | null;
  notes: string | null;
  recordedByName?: string | null;
  createdAt: string;
}

export interface PosProductRow extends AdminProductRow {
  availableBatches: Array<{
    id: number;
    batchNumber: string;
    expiryDate: string;
    quantityRemaining: number;
    location: string;
    isExpired: boolean;
    isNearExpiry: boolean;
  }>;
  hasExpiredOnly: boolean;
}

export interface InvoiceItemDetailRow {
  id: number;
  invoiceId: number;
  productId: number | null;
  batchId: number | null;
  batchNumber: string | null;
  description: string;
  pricingTier: 'retail' | 'wholesale';
  quantity: number;
  costPriceUgx: string;
  unitPriceUgx: string;
  discountUgx: string;
  lineTotalUgx: string;
}

export interface InvoiceDetailRow {
  id: number;
  clientMutationId: string | null;
  invoiceNumber: string;
  invoiceType: 'sale' | 'credit_sale' | 'refund';
  customerId: number | null;
  customerName?: string | null;
  customerPhone?: string | null;
  cashierUserId: number | null;
  cashierName: string | null;
  issueDate: string;
  subtotalUgx: string;
  discountUgx: string;
  totalUgx: string;
  amountPaidUgx: string;
  amountTenderedUgx: string;
  changeUgx: string;
  paymentMethod: string;
  creditApprovedBy: string | null;
  status: string;
  reconciliationFlag: boolean;
  reconciliationNote: string | null;
  isOfflineSale: boolean;
  notes: string | null;
  createdAt: string;
  items: InvoiceItemDetailRow[];
}

export interface SaleReturnRow {
  id: number;
  invoiceId: number;
  invoiceNumber?: string | null;
  returnNumber: string;
  returnDate: string;
  reason: string;
  refundMethod: string;
  refundAmountUgx: string;
  processedByName: string | null;
  restocked: boolean;
  itemsJson: Array<{
    productId: number | null;
    batchId: number | null;
    description: string;
    quantity: number;
    refundUgx: number;
  }>;
  createdAt: string;
}

export interface PurchaseItemRow {
  id: number;
  purchaseId: number;
  productId: number;
  productName?: string | null;
  productSku?: string | null;
  batchNumber: string | null;
  manufacturingDate: string | null;
  expiryDate: string | null;
  quantityOrdered: number;
  quantityReceived: number;
  unitCostUgx: string;
  lineTotalUgx: string;
}

export interface PurchaseOrderDetailRow extends PurchaseRow {
  items: PurchaseItemRow[];
}

export interface SupplierPaymentRow {
  id: number;
  supplierId: number;
  supplierName?: string | null;
  purchaseId: number | null;
  purchaseRef?: string | null;
  paymentDate: string;
  amountUgx: string;
  paymentMethod: string;
  reference: string | null;
  verificationStatus?: 'verified' | 'unverified' | 'rejected';
  isReversal?: boolean;
  reversedSupplierPaymentId?: number | null;
  reversalReason?: string | null;
  isOffline?: boolean;
  notes: string | null;
  recordedByName: string | null;
  createdAt: string;
}

export interface PharmacyReportsBundle {
  from: string;
  to: string;
  dailySales: Array<{ date: string; invoices: number; revenueUgx: number; discountsUgx: number }>;
  monthlySales: Array<{ month: string; invoices: number; revenueUgx: number }>;
  productPerformance: Array<{
    productId: number | null;
    name: string;
    qtySold: number;
    revenueUgx: number;
    costUgx: number;
    grossMarginUgx: number;
    marginPct: number;
  }>;
  grossMarginSummary: {
    revenueUgx: number;
    costUgx: number;
    grossProfitUgx: number;
    marginPct: number;
  };
  stockValuation: {
    totalSkus: number;
    totalUnits: number;
    costValueUgx: number;
    retailValueUgx: number;
    potentialMarginUgx: number;
    items: Array<{
      id: number;
      sku: string;
      name: string;
      category: string;
      stockQty: number;
      costPriceUgx: number;
      sellPriceUgx: number;
      costValueUgx: number;
      retailValueUgx: number;
    }>;
  };
  expiryReport: {
    expiredCount: number;
    nearExpiryCount: number;
    batches: ProductBatchRow[];
  };
  purchaseReport: {
    totalOrders: number;
    totalSpentUgx: number;
    totalPaidUgx: number;
    totalBalanceUgx: number;
    orders: PurchaseRow[];
  };
  cashierReport: Array<{
    cashierName: string;
    invoices: number;
    totalUgx: number;
    cashUgx: number;
    mobileMoneyUgx: number;
    cardBankUgx: number;
    creditUgx: number;
  }>;
}

// --- Phase 9: Financial Management Types ---
export const REVENUE_STREAMS = [
  { key: 'consultations', label: 'Consultations' },
  { key: 'treatments', label: 'Treatments' },
  { key: 'surgery', label: 'Surgery' },
  { key: 'laboratory', label: 'Laboratory services' },
  { key: 'vaccinations', label: 'Vaccinations' },
  { key: 'deworming', label: 'Deworming' },
  { key: 'farm_visits', label: 'Farm visits' },
  { key: 'shop_sales', label: 'Veterinary shop sales' },
  { key: 'medicines', label: 'Medicines' },
  { key: 'animal_feeds', label: 'Animal feeds' },
  { key: 'supplements', label: 'Supplements' },
  { key: 'equipment', label: 'Equipment' },
] as const;

export type RevenueStreamKey = (typeof REVENUE_STREAMS)[number]['key'];

export interface ExpenseCategoryRow {
  id: number;
  slug: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface FinanceExpenseRow {
  id: number;
  clientMutationId: string | null;
  referenceNumber: string | null;
  expenseDate: string;
  category: string;
  payee: string | null;
  description: string;
  amountUgx: string;
  paymentMethod: string;
  paymentReference: string | null;
  verificationStatus: 'unverified' | 'verified' | 'rejected';
  isReversal: boolean;
  reversedExpenseId: number | null;
  reversalReason: string | null;
  isOffline: boolean;
  recordedByName: string | null;
  createdAt: string;
}

export interface FinancialPaymentRow {
  id: number;
  clientMutationId: string | null;
  paymentNumber: string;
  invoiceId: number | null;
  invoiceNumber?: string | null;
  customerId: number | null;
  customerName?: string | null;
  paymentDate: string;
  amountUgx: string;
  paymentMethod: string;
  reference: string | null;
  verificationStatus: 'unverified' | 'verified' | 'rejected';
  verifiedByName: string | null;
  verifiedAt: string | null;
  isReversal: boolean;
  reversedPaymentId: number | null;
  reversalReason: string | null;
  isOffline: boolean;
  recordedByName: string | null;
  notes: string | null;
  createdAt: string;
}

export interface FinancialInvoiceRow extends InvoiceDetailRow {
  taxRatePct: string;
  taxUgx: string;
  outstandingUgx: string;
  dueDate: string | null;
  consultationId?: number | null;
  farmVisitId?: number | null;
  isReversed: boolean;
  reversalOfInvoiceId: number | null;
  reversalReason: string | null;
}

export interface CashMovementRow {
  id: number;
  clientMutationId: string | null;
  registerId: number;
  movementType: string;
  direction: 'in' | 'out';
  amountUgx: string;
  reference: string | null;
  reason: string;
  recordedByName: string | null;
  createdAt: string;
}

export interface CashRegisterRow {
  id: number;
  registerName: string;
  sessionCode: string;
  cashierName: string;
  openedAt: string;
  closedAt: string | null;
  openingBalanceUgx: string;
  expectedClosingUgx: string;
  actualClosingUgx: string | null;
  varianceUgx: string | null;
  varianceNote: string | null;
  status: 'open' | 'closed' | 'reconciled';
  reconciledByName: string | null;
  reconciledAt: string | null;
  movements?: CashMovementRow[];
}

export interface FinancialReportsBundle {
  from: string;
  to: string;
  summary: {
    totalRevenueUgx: number;
    cogsUgx?: number;
    grossProfitUgx?: number;
    totalExpensesUgx: number;
    netProfitUgx: number;
    totalCollectedUgx: number;
    unverifiedPaymentsUgx: number;
    rejectedPaymentsUgx?: number;
    customerReceivablesUgx: number;
    supplierPayablesUgx: number;
    invoiceCount: number;
  };
  dailyRevenue: Array<{ date: string; invoices: number; revenueUgx: number }>;
  weeklyRevenue: Array<{ week: string; invoices: number; revenueUgx: number }>;
  monthlyRevenue: Array<{ month: string; invoices: number; revenueUgx: number }>;
  annualRevenue: Array<{ year: string; invoices: number; revenueUgx: number }>;
  revenueByStream: Array<{ stream: string; label: string; revenueUgx: number }>;
  expensesByCategory: Array<{ category: string; amountUgx: number; count: number }>;
  expensesList: FinanceExpenseRow[];
  profitAndLoss: {
    revenueTotalUgx: number;
    cogsUgx?: number;
    grossProfitUgx?: number;
    expenseTotalUgx: number;
    netProfitUgx: number;
    streams: Array<{ stream: string; label: string; revenueUgx: number }>;
    expenseCategories: Array<{ category: string; amountUgx: number }>;
  };
  cashFlow: {
    inflowsByMethod: Array<{ method: string; verifiedUgx: number; unverifiedUgx: number; totalUgx: number }>;
    outflows: { expensesUgx: number; supplierPaymentsUgx: number; refundsUgx: number; totalOutUgx: number };
    netCashFlowUgx: number;
  };
  customerBalances: Array<{
    customerId: number;
    customerName: string;
    phone: string;
    invoicedUgx: number;
    paidUgx: number;
    outstandingUgx: number;
  }>;
  supplierBalances: Array<{
    supplierId: number;
    supplierName: string;
    phone: string;
    creditTerms: string;
    balanceUgx: number;
  }>;
  paymentReport: Array<{
    method: string;
    count: number;
    verifiedUgx: number;
    unverifiedUgx: number;
    totalUgx: number;
  }>;
  salesReport: Array<{
    invoiceNumber: string;
    date: string;
    customerName: string;
    status: string;
    subtotalUgx: number;
    discountUgx: number;
    taxUgx: number;
    totalUgx: number;
    paidUgx: number;
    outstandingUgx: number;
  }>;
}

// --- Phase 10: Customer Portal Types ---
export type CustomerApprovalStatus =
  | 'pending_approval'
  | 'needs_info'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'merged';

export interface CustomerProfileInfo {
  id: number;
  fullName: string;
  phone: string;
  email: string | null;
  location: string;
  customerType: string;
  altContactName?: string | null;
  altContactPhone?: string | null;
  preferredContactMethod?: string;
  approvalStatus?: CustomerApprovalStatus;
  contactVerified?: boolean;
  contactVerifiedAt?: string | null;
  registrationSource?: string;
  decisionReason?: string | null;
  infoRequestResponse?: string | null;
  privacyAcceptedAt?: string | null;
  termsAcceptedAt?: string | null;
  approvedAt?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  suspendedAt?: string | null;
  createdAt?: string;
}

export interface CustomerApprovalHistoryEntry {
  id: number;
  customerId: number;
  previousStatus: string | null;
  newStatus: string;
  action: string;
  reason: string | null;
  actorUserId: number | null;
  actorName: string;
  actorRole: string;
  createdAt: string;
}

export interface CustomerNotificationItem {
  id: string;
  kind: 'appointment' | 'vaccination' | 'deworming' | 'follow_up' | 'invoice' | 'payment';
  severity: 'info' | 'warning' | 'urgent';
  title: string;
  description: string;
  date: string;
}

export interface CustomerConsultationSummary {
  id: number;
  animalId: number;
  animalName?: string | null;
  visitDate: string;
  presentingComplaint: string;
  clinicalFindings: string | null;
  temperatureC: string | null;
  pulseBpm: string | null;
  respiratoryRateRpm: string | null;
  weightKg: string | null;
  diagnosis: string | null;
  treatmentPlan: string | null;
  followUpDate: string | null;
  followUpRecommendations: string | null;
  status: string;
  signedByName: string | null;
  signedAt: string | null;
}

export interface CustomerPrescriptionSummary {
  id: number;
  animalId: number;
  consultationId: number;
  medicationName: string;
  strength: string | null;
  dosage: string;
  route: string | null;
  frequency: string;
  duration: string;
  quantity: number;
  dispensedQty: number;
  withdrawalPeriod: string | null;
  instructions: string | null;
  status: string;
  createdAt: string;
}

export interface CustomerVaccinationSummary {
  id: number;
  animalId: number;
  animalName?: string | null;
  vaccineName: string;
  batchNumber: string | null;
  dateAdministered: string;
  nextDueDate: string | null;
  administeredByName: string | null;
  notes: string | null;
}

export interface CustomerDewormingSummary {
  id: number;
  animalId: number;
  animalName?: string | null;
  productName: string;
  batchNumber: string | null;
  dateAdministered: string;
  nextDueDate: string | null;
  administeredByName: string | null;
  notes: string | null;
}

export interface CustomerFollowUpSummary {
  id: number;
  animalId: number;
  animalName?: string | null;
  dueDate: string;
  reason: string;
  status: string;
  notes: string | null;
}

export interface CustomerAnimalRecord {
  id: number;
  animalCode: string | null;
  tagOrName: string;
  species: string;
  breed: string | null;
  sex: string;
  dateOfBirth: string | null;
  estimatedAge: string | null;
  weightKg: string | null;
  colorOrMarkings: string | null;
  identificationMarks: string | null;
  microchipOrTag: string | null;
  photoUrl: string | null;
  registrationDate: string | null;
  isGroupOrFlock: boolean;
  headCount: number;
  status: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  _offlinePending?: boolean;
}

export interface CustomerAnimalPassportBundle {
  customer: CustomerProfileInfo;
  animal: CustomerAnimalRecord;
  qrDataUrl: string | null;
  consultations: CustomerConsultationSummary[];
  prescriptions: CustomerPrescriptionSummary[];
  vaccinations: CustomerVaccinationSummary[];
  dewormings: CustomerDewormingSummary[];
  followUpVisits: CustomerFollowUpSummary[];
}

export interface CustomerAppointmentRow {
  id: number;
  bookingRef: string;
  animalName: string;
  animalSpecies: string;
  breed: string | null;
  animalAge: string | null;
  serviceType: string;
  appointmentDate: string;
  appointmentTime: string;
  location: string;
  description: string;
  additionalInfo: string | null;
  photoUrl?: string | null;
  status: AppointmentStatus;
  staffNotes: string | null;
  declineReason?: string | null;
  assignedToName?: string | null;
  arrivedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  _offlinePending?: boolean;
}

export interface CustomerServiceRequestRow {
  id: number;
  bookingRef: string | null;
  requestKind: string;
  location: string;
  animalName?: string | null;
  animalType: string;
  animalCount: number;
  serviceType: string;
  urgency: string;
  preferredContactMethod: string;
  preferredDate: string | null;
  notes: string | null;
  staffNotes: string | null;
  declineReason?: string | null;
  assignedToName?: string | null;
  photoUrl?: string | null;
  status: string;
  createdAt: string;
  _offlinePending?: boolean;
}

export interface CustomerInvoiceRow {
  id: number;
  invoiceNumber: string;
  invoiceType: string;
  issueDate: string;
  dueDate: string | null;
  subtotalUgx: string;
  discountUgx: string;
  taxRatePct: string;
  taxUgx: string;
  totalUgx: string;
  amountPaidUgx: string;
  outstandingUgx: string;
  paymentMethod: string;
  status: string;
  isReversed: boolean;
  notes: string | null;
  items: Array<{
    id: number;
    description: string;
    revenueStream: string;
    quantity: number;
    unitPriceUgx: string;
    discountUgx: string;
    lineTotalUgx: string;
  }>;
}

export interface CustomerPaymentRow {
  id: number;
  paymentNumber: string;
  invoiceId: number | null;
  invoiceNumber: string | null;
  paymentDate: string;
  amountUgx: string;
  paymentMethod: string;
  reference: string | null;
  verificationStatus: 'unverified' | 'verified' | 'rejected';
  isReversal: boolean;
  notes: string | null;
  createdAt: string;
}

export interface CustomerDashboardBundle {
  customer: CustomerProfileInfo;
  summary: {
    registeredAnimals: number;
    upcomingAppointments: number;
    recentConsultations: number;
    vaccinationsDue: number;
    outstandingBalanceUgx: number;
    openRequests: number;
  };
  animals: CustomerAnimalRecord[];
  upcomingAppointments: CustomerAppointmentRow[];
  recentConsultations: CustomerConsultationSummary[];
  activePrescriptions?: Array<CustomerPrescriptionSummary & { animalName?: string }>;
  vaccinationsDue: CustomerVaccinationSummary[];
  recentInvoices: CustomerInvoiceRow[];
  notifications: CustomerNotificationItem[];
  syncedAt: string;
}

