/**
 * @fileoverview Canonical Role-Based Access Control (RBAC) permission catalog and
 * built-in role seeds for Hope Veterinary Services.
 *
 * How RBAC works:
 * - Every protected Express route checks `requirePermission('<key>')` (or `requireRole`).
 * - Built-in roles are inserted idempotently into `rbac_roles` on server startup via
 *   `ensureBuiltinRoles()` (`src/db/users.ts`) so admin customizations persist.
 * - The `'admin'` role slug always bypasses individual permission checks server-side
 *   and client-side to prevent accidental administrator lockout.
 */
export interface PermissionDefinition {
  key: string;
  label: string;
  group: string;
}

/**
 * Master list of granular permission strings assignable to any built-in or custom role.
 * Add new permissions here first, then reference them in route middleware and UI guards.
 */
export const PERMISSION_CATALOG: PermissionDefinition[] = [
  { key: 'dashboard.view', label: 'View Dashboard', group: 'Overview' },
  { key: 'appointments.view', label: 'View Appointments', group: 'Appointments' },
  { key: 'appointments.manage', label: 'Approve & Manage Appointments', group: 'Appointments' },
  { key: 'patients.view', label: 'View Animal Patients', group: 'Clinical Care' },
  { key: 'patients.manage', label: 'Register & Edit Patients', group: 'Clinical Care' },
  { key: 'customers.view', label: 'View Customers', group: 'Clinical Care' },
  { key: 'customers.manage', label: 'Register & Edit Customers', group: 'Clinical Care' },
  { key: 'customers.approve', label: 'Review & Approve Customer Accounts', group: 'Clinical Care' },
  { key: 'consultations.view', label: 'View Consultations', group: 'Clinical Care' },
  { key: 'consultations.manage', label: 'Record Consultations', group: 'Clinical Care' },
  { key: 'prescriptions.view', label: 'View Prescriptions', group: 'Clinical Care' },
  { key: 'prescriptions.manage', label: 'Issue & Dispense Prescriptions', group: 'Clinical Care' },
  { key: 'vaccinations.view', label: 'View Vaccinations', group: 'Clinical Care' },
  { key: 'vaccinations.manage', label: 'Record Vaccinations', group: 'Clinical Care' },
  { key: 'laboratory.view', label: 'View Laboratory Orders', group: 'Clinical Care' },
  { key: 'laboratory.manage', label: 'Manage Laboratory Results', group: 'Clinical Care' },
  { key: 'pharmacy.view', label: 'View Pharmacy', group: 'Pharmacy & Shop' },
  { key: 'pharmacy.manage', label: 'Manage Pharmacy Stock', group: 'Pharmacy & Shop' },
  { key: 'shop.view', label: 'View Veterinary Shop', group: 'Pharmacy & Shop' },
  { key: 'shop.manage', label: 'Manage Shop Catalogue', group: 'Pharmacy & Shop' },
  { key: 'pos.view', label: 'Open Point of Sale', group: 'Pharmacy & Shop' },
  { key: 'pos.transact', label: 'Process Sales & Receipts', group: 'Pharmacy & Shop' },
  { key: 'inventory.view', label: 'View Inventory & Alerts', group: 'Operations & Farms' },
  { key: 'inventory.manage', label: 'Adjust Inventory Stock', group: 'Operations & Farms' },
  { key: 'suppliers.view', label: 'View Suppliers', group: 'Operations & Farms' },
  { key: 'suppliers.manage', label: 'Manage Suppliers', group: 'Operations & Farms' },
  { key: 'purchases.view', label: 'View Purchases', group: 'Operations & Farms' },
  { key: 'purchases.manage', label: 'Create & Receive Purchases', group: 'Operations & Farms' },
  { key: 'farms.view', label: 'View Farm Management', group: 'Operations & Farms' },
  { key: 'farms.manage', label: 'Manage Farms & Visits', group: 'Operations & Farms' },
  { key: 'finance.view', label: 'View Finance & Invoices', group: 'Finance' },
  { key: 'finance.manage', label: 'Manage Invoices & Payments', group: 'Finance' },
  { key: 'expenses.view', label: 'View Expenses', group: 'Finance' },
  { key: 'expenses.manage', label: 'Record Expenses', group: 'Finance' },
  { key: 'reports.view', label: 'View Business Reports', group: 'Administration' },
  { key: 'employees.view', label: 'View Staff Directory', group: 'Administration' },
  { key: 'employees.manage', label: 'Register, Edit & Deactivate Staff', group: 'Administration' },
  { key: 'roles.manage', label: 'Create Roles & Manage Permissions', group: 'Administration' },
  { key: 'cms.view', label: 'View Website CMS', group: 'Administration' },
  { key: 'cms.manage', label: 'Edit Website Content', group: 'Administration' },
  { key: 'settings.view', label: 'View Settings', group: 'Administration' },
  { key: 'settings.manage', label: 'Manage System Settings', group: 'Administration' },
  { key: 'devices.manage', label: 'Manage Staff Sessions & Devices', group: 'Administration' },
];

export const ALL_PERMISSION_KEYS = PERMISSION_CATALOG.map((p) => p.key);

export interface BuiltinRoleSeed {
  slug: string;
  name: string;
  description: string;
  isSystem: boolean;
  isStaff: boolean;
  permissions: string[];
}

/**
 * Default role templates seeded into PostgreSQL (`rbac_roles`) on first boot.
 * Changing a permission list here only affects fresh databases; update existing roles
 * through the Portal -> Employees & Roles manager.
 */
export const BUILTIN_ROLES: BuiltinRoleSeed[] = [
  {
    slug: 'admin',
    name: 'Administrator',
    description: 'Full access to all clinic, pharmacy, finance, website CMS, staff, and security settings.',
    isSystem: true,
    isStaff: true,
    permissions: [...ALL_PERMISSION_KEYS],
  },
  {
    slug: 'veterinarian',
    name: 'Veterinary doctor',
    description: 'Clinical consultations, diagnoses, prescriptions, vaccinations, laboratory, farm visits, and appointments.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'appointments.view',
      'appointments.manage',
      'patients.view',
      'patients.manage',
      'customers.view',
      'customers.manage',
      'customers.approve',
      'consultations.view',
      'consultations.manage',
      'prescriptions.view',
      'prescriptions.manage',
      'vaccinations.view',
      'vaccinations.manage',
      'laboratory.view',
      'laboratory.manage',
      'pharmacy.view',
      'shop.view',
      'inventory.view',
      'farms.view',
      'farms.manage',
      'reports.view',
      'cms.view',
      'cms.manage',
      'settings.view',
    ],
  },
  {
    slug: 'veterinary_assistant',
    name: 'Veterinary assistant',
    description: 'Supports examinations, patient registration, vaccinations, laboratory samples, and farm visits.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'appointments.view',
      'patients.view',
      'patients.manage',
      'customers.view',
      'consultations.view',
      'prescriptions.view',
      'vaccinations.view',
      'vaccinations.manage',
      'laboratory.view',
      'laboratory.manage',
      'farms.view',
      'farms.manage',
      'settings.view',
    ],
  },
  {
    slug: 'pharmacy_attendant',
    name: 'Pharmacy attendant',
    description: 'Dispenses approved prescriptions, monitors expiry dates, and maintains pharmacy stock.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'prescriptions.view',
      'prescriptions.manage',
      'pharmacy.view',
      'pharmacy.manage',
      'shop.view',
      'inventory.view',
      'inventory.manage',
      'suppliers.view',
      'purchases.view',
      'pos.view',
      'settings.view',
    ],
  },
  {
    slug: 'shop_attendant',
    name: 'Shop attendant',
    description: 'Manages veterinary shop products, customer enquiries, and retail sales assistance.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'shop.view',
      'shop.manage',
      'inventory.view',
      'pos.view',
      'pos.transact',
      'customers.view',
      'settings.view',
    ],
  },
  {
    slug: 'cashier',
    name: 'Cashier',
    description: 'Handles point-of-sale checkout, receipts, and daily invoice collection tracking.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'pos.view',
      'pos.transact',
      'shop.view',
      'customers.view',
      'finance.view',
      'settings.view',
    ],
  },
  {
    slug: 'accountant',
    name: 'Accountant',
    description: 'Monitors revenue, invoices, expenses, purchases, and financial performance reports.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'finance.view',
      'finance.manage',
      'expenses.view',
      'expenses.manage',
      'purchases.view',
      'suppliers.view',
      'reports.view',
      'settings.view',
    ],
  },
  {
    slug: 'inventory_manager',
    name: 'Inventory manager',
    description: 'Oversees stock levels, reorder alerts, expiry tracking, suppliers, and purchase orders.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'inventory.view',
      'inventory.manage',
      'pharmacy.view',
      'pharmacy.manage',
      'shop.view',
      'suppliers.view',
      'suppliers.manage',
      'purchases.view',
      'purchases.manage',
      'reports.view',
      'settings.view',
    ],
  },
  {
    slug: 'receptionist',
    name: 'Receptionist',
    description: 'Coordinates appointments, customer intake, on-call requests, and basic patient records.',
    isSystem: true,
    isStaff: true,
    permissions: [
      'dashboard.view',
      'appointments.view',
      'appointments.manage',
      'customers.view',
      'customers.manage',
      'patients.view',
      'patients.manage',
      'settings.view',
    ],
  },
  {
    slug: 'customer',
    name: 'Customer',
    description: 'Public customer account with access only to personal customer portal features.',
    isSystem: true,
    isStaff: false,
    permissions: [],
  },
];

// Map legacy enum role values to canonical role_slug values
export function mapLegacyRoleToSlug(legacyRole: string): string {
  switch (legacyRole) {
    case 'pharmacist':
      return 'pharmacy_attendant';
    case 'field_officer':
      return 'veterinary_assistant';
    default:
      return legacyRole;
  }
}

/**
 * Maps a fine-grained `role_slug` (including custom admin roles) back to one of the
 * 6 legacy PostgreSQL `user_role` enum values kept for backward compatibility with
 * older `requireRole(...)` route guards. Unknown custom slugs safely default to
 * `'receptionist'` (least-privileged staff enum).
 */
export function mapSlugToLegacyEnum(
  slug: string,
): 'admin' | 'veterinarian' | 'pharmacist' | 'receptionist' | 'field_officer' | 'customer' {
  switch (slug) {
    case 'admin':
      return 'admin';
    case 'veterinarian':
      return 'veterinarian';
    case 'pharmacy_attendant':
    case 'pharmacist':
    case 'inventory_manager':
      return 'pharmacist';
    case 'receptionist':
    case 'shop_attendant':
    case 'cashier':
    case 'accountant':
      return 'receptionist';
    case 'veterinary_assistant':
    case 'field_officer':
      return 'field_officer';
    case 'customer':
      return 'customer';
    default:
      return 'receptionist';
  }
}
