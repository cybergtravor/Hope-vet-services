/**
 * @fileoverview The staff portal's modules: their names, order, who may open them, and the
 * short guidance staff can open on each screen. The address of a module is
 * `/portal/<id with hyphens>`. The server checks the same permissions on every request;
 * this list only decides what is shown.
 */
import {
  BarChart3, Bell, BellRing, Boxes, Calendar, CreditCard, FileText, FlaskConical, Globe, HeartPulse,
  LayoutDashboard, MessageSquareQuote, PawPrint, Pill, Receipt, RefreshCw, Settings, ShoppingBag,
  ShoppingCart, Stethoscope, Syringe, Tractor, Truck, UserCheck, UserCog, Users, Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface PortalModule {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Any one of these permissions is enough. */
  permission?: string | string[];
  /** What the screen is for, then how to use it. */
  help: [purpose: string, ...steps: string[]];
}

export const PORTAL_GROUPS: Array<{ label: string; modules: PortalModule[] }> = [
  {
    label: 'Today',
    modules: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view',
        help: ['Shows what needs attention now.', 'Select any figure or row to open the screen behind it.', 'The counts come from saved records, so they change as your team works.'] },
      { id: 'appointments', label: 'Appointments', icon: Calendar, permission: 'appointments.view',
        help: ['Bookings, on-call requests and messages from the website.', 'Confirm or decline a pending booking first. The client sees the change in their account.', 'Two bookings cannot share the same time. Choose another time if you are told a slot is taken.', 'Check the animal in when it arrives, and out when it leaves.'] },
      { id: 'customer_approvals', label: 'New accounts', icon: UserCheck, permission: 'customers.approve',
        help: ['People who registered online and are waiting for approval.', 'Check the name and phone number before you approve.', 'If the person is already a client, choose “Approve and link” so their history stays in one record.', 'Ask for more information, or reject with a reason. The applicant can read what you write.'] },
      { id: 'followups', label: 'Reminders', icon: BellRing, permission: ['patients.view', 'vaccinations.view', 'appointments.view'],
        help: ['Animals due for a vaccination, deworming or follow-up visit.', 'Work from the top: overdue animals come first.', 'Mark a reminder as done after you have contacted the owner.'] },
      { id: 'notifications', label: 'Notifications', icon: Bell, permission: 'dashboard.view',
        help: ['Alerts sent to you by the system.', 'Open an alert to go to the matching screen.'] },
    ],
  },
  {
    label: 'Animal care',
    modules: [
      { id: 'customers', label: 'Clients', icon: Users, permission: 'customers.view',
        help: ['Everyone who brings animals to the clinic.', 'Search by name or phone before adding someone, to avoid a second record for the same person.'] },
      { id: 'patients', label: 'Animals', icon: PawPrint, permission: 'patients.view',
        help: ['Each animal, herd or flock and its full history.', 'Open an animal to see visits, treatments, weights and documents together.', 'Register the owner first if they are new.'] },
      { id: 'consultations', label: 'Consultations', icon: Stethoscope, permission: 'consultations.view',
        help: ['The clinical record of each visit.', 'Write findings, diagnosis and treatment while the animal is with you.', 'Corrections are kept beside the original entry. Nothing is overwritten.'] },
      { id: 'prescriptions', label: 'Prescriptions', icon: FileText, permission: 'prescriptions.view',
        help: ['Medicines prescribed and what has been given out.', 'Prescription-only medicines can be dispensed only against an active prescription.'] },
      { id: 'vaccinations', label: 'Vaccination', icon: Syringe, permission: 'vaccinations.view',
        help: ['Doses given and when the next is due.', 'Record the batch number and next due date each time. The reminder is made from that date.'] },
      { id: 'laboratory', label: 'Laboratory', icon: FlaskConical, permission: 'laboratory.view',
        help: ['Tests requested and their results.', 'Enter the result on the request, so it appears in the animal’s history.'] },
      { id: 'surgery', label: 'Surgery and admissions', icon: HeartPulse, permission: 'consultations.view',
        help: ['Operations and animals staying at the clinic.', 'Record the owner’s consent before surgery.', 'Discharge the animal when it goes home.'] },
      { id: 'farms', label: 'Farms and visits', icon: Tractor, permission: 'farms.view',
        help: ['Farms you look after and visits to them.', 'You can record a visit without internet. It is sent when you are connected again.'] },
    ],
  },
  {
    label: 'Pharmacy and shop',
    modules: [
      { id: 'pos', label: 'Point of sale', icon: CreditCard, permission: 'pos.view',
        help: ['Sell products and services and print a receipt.', 'Open your cash shift before the first sale and count the drawer when you close it.', 'Mobile money is recorded, not checked with the network. Look for the payment message before you hand over goods.', 'Sales made offline are sent later. Stock is corrected at that point.'] },
      { id: 'pharmacy', label: 'Pharmacy', icon: Pill, permission: 'pharmacy.view',
        help: ['Medicines, batches, expiry dates and dispensing.', 'The batch that expires first is used first.', 'Expired batches cannot be sold or dispensed.'] },
      { id: 'shop', label: 'Shop products', icon: ShoppingBag, permission: 'shop.view',
        help: ['Products you sell and their prices.', 'A price appears on the website only after it is approved.'] },
      { id: 'inventory', label: 'Stock', icon: Boxes, permission: 'inventory.view',
        help: ['How much is in stock and every movement in or out.', 'Use a stock-take to enter what you counted. The difference is recorded for you.', 'Always give a reason. Entries cannot be deleted.'] },
      { id: 'purchases', label: 'Purchases', icon: ShoppingCart, permission: 'purchases.view',
        help: ['Orders to suppliers and goods received.', 'Stock goes up when you receive goods, not when you place the order.'] },
      { id: 'suppliers', label: 'Suppliers', icon: Truck, permission: 'suppliers.view',
        help: ['Who you buy from and what you owe them.'] },
    ],
  },
  {
    label: 'Money',
    modules: [
      { id: 'finance', label: 'Invoices and payments', icon: Wallet, permission: 'finance.view',
        help: ['What clients owe and what they have paid.', 'Record part payments against the invoice. The balance updates itself.', 'Correct a mistake with a reversal, so the history stays complete.'] },
      { id: 'expenses', label: 'Expenses', icon: Receipt, permission: 'expenses.view',
        help: ['Money spent by the clinic.', 'Attach the receipt when you have one.'] },
      { id: 'reports', label: 'Reports', icon: BarChart3, permission: 'reports.view',
        help: ['Totals by date for money, stock and clinic work.', 'Choose the dates first, then print or export.'] },
    ],
  },
  {
    label: 'Manage',
    modules: [
      { id: 'employees', label: 'Staff and access', icon: UserCog, permission: ['employees.view', 'roles.manage'],
        help: ['Who can sign in and what each role may do.', 'Suspend someone who leaves. Their past work stays on record.'] },
      { id: 'cms', label: 'Website content', icon: Globe, permission: 'cms.view',
        help: ['Text, photos, services and articles on the public website.', 'Changes show on the website when you publish them.', 'Publish a photo or case only with the owner’s permission.'] },
      { id: 'feedback', label: 'Client feedback', icon: MessageSquareQuote, permission: ['customers.manage', 'cms.manage'],
        help: ['What clients say after a visit.', 'Ask before you publish someone’s words on the website.'] },
      { id: 'sync', label: 'Offline records', icon: RefreshCw,
        help: ['Work saved on this device that has not reached the clinic’s server.', 'Keep this device and do not clear the browser until the list is empty.', 'If two people changed the same record, compare both versions and choose one.'] },
      { id: 'settings', label: 'My account', icon: Settings,
        help: ['Your name, role and device security.', 'Set a PIN on shared devices so the screen can be locked.'] },
    ],
  },
];

export const PORTAL_MODULES = PORTAL_GROUPS.flatMap((group) => group.modules);

/** Other names used by older notifications and dashboard links. */
const ALIASES: Record<string, string> = { animals: 'patients', billing: 'finance', invoices: 'finance' };

export function findPortalModule(id: string): PortalModule | undefined {
  const normal = id.replaceAll('-', '_');
  return PORTAL_MODULES.find((module) => module.id === (ALIASES[normal] ?? normal));
}

export function portalPath(id: string, query: Record<string, string | number | undefined> = {}): string {
  const module = findPortalModule(id);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const search = params.toString();
  return `/portal/${(module?.id ?? 'dashboard').replaceAll('_', '-')}${search ? `?${search}` : ''}`;
}
