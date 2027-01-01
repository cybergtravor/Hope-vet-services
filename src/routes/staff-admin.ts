/**
 * @fileoverview Phase 6 API routes: logout/session revocation, live portal dashboard metrics,
 * staff directory & pre-registration, dynamic RBAC role management, active device/session
 * controls, and operational portal endpoints (customers, suppliers, labs, farms, expenses).
 *
 * Security: All endpoints verify Firebase Auth via `requireAuth` and enforce granular
 * permissions from `rbac_roles` via `requirePermission(...)`.
 */
import { periodTotals } from '../services/sales-ledger.ts';
import { clinicToday, toClinicDate } from '../lib/clinic-date.ts';
import crypto from 'crypto';
import express from 'express';
import { and, count, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  animals,
  appointments,
  consultations,
  contactMessages,
  customers,
  dewormings,
  expenses,
  farms,
  farmVisits,
  followUpVisits,
  hospitalisations,
  invoices,
  labOrders,
  prescriptions,
  products,
  purchases,
  rbacRoles,
  saleReturns,
  serviceRequests,
  servicesContent,
  staffActivityLogs,
  stockTransactions,
  suppliers,
  surgeries,
  syncLogs,
  userDevices,
  users,
  userSessions,
  vaccinations,
} from '../db/schema.ts';
import { clearFileAccessCookie } from '../server/file-access.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  ensureBuiltinRoles,
  logStaffActivity,
} from '../db/users.ts';
import { ALL_PERMISSION_KEYS, mapSlugToLegacyEnum, PERMISSION_CATALOG } from '../config/rbac.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';

const router = express.Router();

const ACTIVE_APPOINTMENT_STATUSES = ['pending', 'approved', 'confirmed', 'rescheduled', 'in_progress'] as const;

function addDaysIso(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// --- Session logout & ping ---
router.post('/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  clearFileAccessCookie(res);
  try {
    if (req.appUser) {
      await db
        .update(userSessions)
        .set({ isRevoked: true, revokedAt: new Date() })
        .where(
          and(
            eq(userSessions.userId, req.appUser.id),
            eq(userSessions.deviceId, req.appUser.deviceId),
            eq(userSessions.isRevoked, false),
          ),
        );
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout session revoke failed:', error);
    res.status(500).json({ error: 'Unable to revoke session.' });
  }
});

// --- Dashboard Live Metrics, Role-Aware Lists & Permission-Filtered Data ---
router.get(
  '/dashboard/overview',
  requireAuth,
  requirePermission('dashboard.view'),
  async (req: AuthRequest, res) => {
    try {
      const todayIso = clinicToday();
      const startOfMonthIso = `${todayIso.slice(0, 7)}-01`;
      const plus7Iso = addDaysIso(todayIso, 7);
      const plus14Iso = addDaysIso(todayIso, 14);
      const plus30Iso = addDaysIso(todayIso, 30);

      const perms = new Set(req.appUser?.permissions ?? []);
      const isAdmin = req.appUser?.roleSlug === 'admin';
      const can = (p: string) => isAdmin || perms.has(p);

      const canFinance = can('finance.view') || can('reports.view');
      const canSales = canFinance || can('pos.view') || can('pos.transact');
      const canExpenses = can('expenses.view') || canFinance;
      const canInventory =
        can('inventory.view') ||
        can('pharmacy.view') ||
        can('shop.view') ||
        can('suppliers.view') ||
        can('purchases.view');
      const canAppointments = can('appointments.view');
      const canPatients = can('patients.view');
      const canCustomers = can('customers.view');
      const canApproveCustomers = can('customers.approve');
      const canConsults = can('consultations.view');
      const canRx = can('prescriptions.view') || can('pharmacy.view');
      const canVacc = can('vaccinations.view');
      const canLab = can('laboratory.view');
      const canActivity =
        can('employees.view') || can('roles.manage') || can('devices.manage') || can('reports.view');
      const canAdminSummary =
        can('employees.view') || can('roles.manage') || can('devices.manage') || can('settings.manage');

      // Query only the tables the signed-in user is permitted to inspect
      const [
        animalCountRes,
        totalCustomersRes,
        pendingCustomersRes,
        todayApptsRows,
        upcomingApptsRows,
        pendingApptCountRes,
        onCallRows,
        unreadEnquiriesRows,
        consultationsCountRes,
        todaysConsultsRows,
        recentConsultsRows,
        followUpRows,
        vaccDueCountRes,
        vaccDueRows,
        dewormDueCountRes,
        dewormDueRows,
        activeHospRows,
        upcomingSurgeryRows,
        pendingLabRows,
        pendingRxCountRes,
        pendingRxRows,
        allInvoices,
        recentExpenses,
        allProducts,
        recentStock,
        suppliersCountRes,
        pendingPurchasesCountRes,
        returnsCountRes,
        recentActivityRows,
        pendingApprovalsRows,
        staffCountsRes,
        rolesCountRes,
        activeSessionsRes,
        syncStatsRes,
        servicesCountRes,
        auditCountRes,
      ] = await Promise.all([
        canPatients
          ? db.select({ value: count() }).from(animals)
          : Promise.resolve([{ value: 0 }]),
        canCustomers || canApproveCustomers
          ? db.select({ value: count() }).from(customers)
          : Promise.resolve([{ value: 0 }]),
        canCustomers || canApproveCustomers
          ? db
              .select({ value: count() })
              .from(customers)
              .where(inArray(customers.approvalStatus, ['pending_approval', 'needs_info']))
          : Promise.resolve([{ value: 0 }]),
        canAppointments
          ? db
              .select()
              .from(appointments)
              .where(eq(appointments.appointmentDate, todayIso))
              .orderBy(appointments.appointmentTime)
              .limit(25)
          : Promise.resolve([]),
        canAppointments
          ? db
              .select()
              .from(appointments)
              .where(
                and(
                  gte(appointments.appointmentDate, addDaysIso(todayIso, 1)),
                  lte(appointments.appointmentDate, plus7Iso),
                  inArray(appointments.status, [...ACTIVE_APPOINTMENT_STATUSES]),
                ),
              )
              .orderBy(appointments.appointmentDate, appointments.appointmentTime)
              .limit(15)
          : Promise.resolve([]),
        canAppointments
          ? db.select({ value: count() }).from(appointments).where(eq(appointments.status, 'pending'))
          : Promise.resolve([{ value: 0 }]),
        canAppointments
          ? db
              .select()
              .from(serviceRequests)
              .where(
                and(
                  eq(serviceRequests.requestKind, 'on_call'),
                  inArray(serviceRequests.status, ['pending', 'accepted', 'scheduled']),
                ),
              )
              .orderBy(desc(serviceRequests.createdAt))
              .limit(15)
          : Promise.resolve([]),
        canAppointments || canCustomers
          ? db
              .select()
              .from(contactMessages)
              .where(eq(contactMessages.status, 'new'))
              .orderBy(desc(contactMessages.createdAt))
              .limit(10)
          : Promise.resolve([]),
        canConsults
          ? db.select({ value: count() }).from(consultations)
          : Promise.resolve([{ value: 0 }]),
        canConsults
          ? db
              .select()
              .from(consultations)
              .where(eq(consultations.visitDate, todayIso))
              .orderBy(desc(consultations.createdAt))
              .limit(10)
          : Promise.resolve([]),
        canConsults
          ? db.select().from(consultations).orderBy(desc(consultations.createdAt)).limit(8)
          : Promise.resolve([]),
        canPatients || canConsults
          ? db
              .select()
              .from(followUpVisits)
              .where(
                and(
                  inArray(followUpVisits.status, ['scheduled', 'missed']),
                  lte(followUpVisits.dueDate, plus14Iso),
                ),
              )
              .orderBy(followUpVisits.dueDate)
              .limit(12)
          : Promise.resolve([]),
        canVacc
          ? db
              .select({ value: count() })
              .from(vaccinations)
              .where(and(lte(vaccinations.nextDueDate, plus14Iso), isLatestVaccination))
          : Promise.resolve([{ value: 0 }]),
        canVacc
          ? db
              .select({
                id: vaccinations.id,
                animalId: vaccinations.animalId,
                vaccineName: vaccinations.vaccineName,
                nextDueDate: vaccinations.nextDueDate,
              })
              .from(vaccinations)
              .where(and(lte(vaccinations.nextDueDate, plus14Iso), isLatestVaccination))
              .orderBy(vaccinations.nextDueDate)
              .limit(10)
          : Promise.resolve([]),
        canVacc
          ? db
              .select({ value: count() })
              .from(dewormings)
              .where(and(lte(dewormings.nextDueDate, plus14Iso), isLatestDeworming))
          : Promise.resolve([{ value: 0 }]),
        canVacc
          ? db
              .select({
                id: dewormings.id,
                animalId: dewormings.animalId,
                productName: dewormings.productName,
                nextDueDate: dewormings.nextDueDate,
              })
              .from(dewormings)
              .where(and(lte(dewormings.nextDueDate, plus14Iso), isLatestDeworming))
              .orderBy(dewormings.nextDueDate)
              .limit(10)
          : Promise.resolve([]),
        canPatients
          ? db
              .select()
              .from(hospitalisations)
              .where(eq(hospitalisations.status, 'admitted'))
              .orderBy(desc(hospitalisations.admissionDate))
              .limit(10)
          : Promise.resolve([]),
        canConsults
          ? db
              .select()
              .from(surgeries)
              .where(eq(surgeries.status, 'scheduled'))
              .orderBy(surgeries.surgeryDate)
              .limit(10)
          : Promise.resolve([]),
        canLab
          ? db
              .select()
              .from(labOrders)
              .where(inArray(labOrders.status, ['requested', 'in_progress']))
              .orderBy(desc(labOrders.createdAt))
              .limit(10)
          : Promise.resolve([]),
        canRx
          ? db.select({ value: count() }).from(prescriptions).where(eq(prescriptions.status, 'pending'))
          : Promise.resolve([{ value: 0 }]),
        canRx
          ? db
              .select()
              .from(prescriptions)
              .where(eq(prescriptions.status, 'pending'))
              .orderBy(desc(prescriptions.createdAt))
              .limit(10)
          : Promise.resolve([]),
        canSales
          ? db.select().from(invoices).orderBy(desc(invoices.createdAt)).limit(8)
          : Promise.resolve([]),
        canExpenses
          ? db.select().from(expenses).orderBy(desc(expenses.createdAt)).limit(10)
          : Promise.resolve([]),
        canInventory
          ? db.select().from(products).where(eq(products.isActive, true)).orderBy(products.name)
          : Promise.resolve([]),
        canInventory && (canFinance || can('inventory.view'))
          ? db.select().from(stockTransactions).orderBy(desc(stockTransactions.createdAt)).limit(10)
          : Promise.resolve([]),
        canInventory
          ? db.select({ value: count() }).from(suppliers).where(eq(suppliers.isActive, true))
          : Promise.resolve([{ value: 0 }]),
        canInventory
          ? db
              .select({ value: count() })
              .from(purchases)
              .where(inArray(purchases.status, ['draft', 'ordered', 'pending', 'partial']))
          : Promise.resolve([{ value: 0 }]),
        canSales || canInventory
          ? db.select({ value: count() }).from(saleReturns)
          : Promise.resolve([{ value: 0 }]),
        canActivity
          ? db.select().from(staffActivityLogs).orderBy(desc(staffActivityLogs.createdAt)).limit(15)
          : Promise.resolve([]),
        canApproveCustomers
          ? db
              .select({
                id: customers.id,
                fullName: customers.fullName,
                phone: customers.phone,
                location: customers.location,
                approvalStatus: customers.approvalStatus,
                registrationSource: customers.registrationSource,
                createdAt: customers.createdAt,
              })
              .from(customers)
              .where(inArray(customers.approvalStatus, ['pending_approval', 'needs_info']))
              .orderBy(desc(customers.createdAt))
              .limit(10)
          : Promise.resolve([]),
        canAdminSummary
          ? db
              .select({
                total: sql<number>`count(*)::int`,
                active: sql<number>`count(*) filter (where ${users.isActive} = true)::int`,
              })
              .from(users)
              .where(ne(users.roleSlug, 'customer'))
          : Promise.resolve([{ total: 0, active: 0 }]),
        canAdminSummary
          ? db.select({ value: count() }).from(rbacRoles)
          : Promise.resolve([{ value: 0 }]),
        canAdminSummary
          ? db.select({ value: count() }).from(userSessions).where(eq(userSessions.isRevoked, false))
          : Promise.resolve([{ value: 0 }]),
        canAdminSummary
          ? db
              .select({
                cnt: sql<number>`count(*)::int`,
                lastAt: sql<string | null>`max(${syncLogs.createdAt})::text`,
              })
              .from(syncLogs)
          : Promise.resolve([{ cnt: 0, lastAt: null }]),
        canAdminSummary
          ? db.select({ value: count() }).from(servicesContent)
          : Promise.resolve([{ value: 0 }]),
        canAdminSummary
          ? db.select({ value: count() }).from(staffActivityLogs)
          : Promise.resolve([{ value: 0 }]),
      ]);

      // Resolve animal names in a single batched lookup
      const neededAnimalIds = Array.from(
        new Set([
          ...vaccDueRows.map((v) => v.animalId),
          ...dewormDueRows.map((d) => d.animalId),
          ...followUpRows.map((f) => f.animalId),
          ...todaysConsultsRows.map((c) => c.animalId),
          ...recentConsultsRows.map((c) => c.animalId),
          ...activeHospRows.map((h) => h.animalId),
          ...upcomingSurgeryRows.map((s) => s.animalId),
          ...pendingRxRows.map((r) => r.animalId),
        ]),
      );
      const animalNameMap = new Map<number, string>();
      if (neededAnimalIds.length > 0) {
        const aRows = await db
          .select({ id: animals.id, tagOrName: animals.tagOrName })
          .from(animals)
          .where(inArray(animals.id, neededAnimalIds));
        for (const a of aRows) animalNameMap.set(a.id, a.tagOrName);
      }

      // Financial computations (only exposed to roles with finance/sales access)
      const [salesToday, salesMonth, invoiceTotals] = await Promise.all([
        periodTotals(todayIso, todayIso),
        periodTotals(startOfMonthIso, todayIso),
        db
          .select({
            soldCount: sql<number>`count(*) filter (where ${invoices.status} in ('paid', 'partial'))::int`,
            soldTotal: sql<string>`coalesce(sum(${invoices.totalUgx}) filter (where ${invoices.status} in ('paid', 'partial')), 0)`,
            owedCount: sql<number>`count(*) filter (where ${invoices.outstandingUgx} > 0)::int`,
            owedTotal: sql<string>`coalesce(sum(${invoices.outstandingUgx}), 0)`,
          })
          .from(invoices)
          .where(and(ne(invoices.status, 'void'), eq(invoices.isReversed, false))),
      ]);
      const shopSalesCount = invoiceTotals[0].soldCount;
      const shopSalesTotalUgx = Number(invoiceTotals[0].soldTotal);
      const outstandingInvoicesCount = invoiceTotals[0].owedCount;
      const outstandingInvoicesTotalUgx = Number(invoiceTotals[0].owedTotal);

      const lowStockList = allProducts
        .filter((p) => p.stockQty <= p.reorderLevel)
        .map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          stockQty: p.stockQty,
          reorderLevel: p.reorderLevel,
        }));

      const expiringList = allProducts
        .filter((p) => Boolean(p.expiryDate) && p.expiryDate! <= plus30Iso)
        .map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          expiryDate: p.expiryDate!,
          stockQty: p.stockQty,
        }));

      const expiredCount = allProducts.filter(
        (p) => Boolean(p.expiryDate) && p.expiryDate! < todayIso,
      ).length;

      const recentTransactions = canFinance || canExpenses
        ? [
            ...(canFinance
              ? allInvoices.slice(0, 8).map((inv) => ({
                  id: `inv-${inv.id}`,
                  kind: 'invoice' as const,
                  title: `Invoice ${inv.invoiceNumber}`,
                  subtitle: `${inv.paymentMethod.replace('_', ' ')}`,
                  amountUgx: Number(inv.totalUgx ?? 0),
                  status: inv.status,
                  date: inv.issueDate,
                }))
              : []),
            ...(canExpenses
              ? recentExpenses.slice(0, 6).map((exp) => ({
                  id: `exp-${exp.id}`,
                  kind: 'expense' as const,
                  title: exp.description,
                  subtitle: exp.category,
                  amountUgx: -Number(exp.amountUgx ?? 0),
                  status: 'recorded',
                  date: exp.expenseDate,
                }))
              : []),
            ...(canFinance
              ? recentStock.slice(0, 4).map((st) => ({
                  id: `stk-${st.id}`,
                  kind: 'stock' as const,
                  title: `Stock ${st.transactionType}`,
                  subtitle: st.reference ?? `Qty change: ${st.quantityChange}`,
                  amountUgx: st.unitCostUgx ? Number(st.unitCostUgx) * Math.abs(st.quantityChange) : null,
                  status: st.transactionType,
                  date: toClinicDate(st.createdAt),
                }))
              : []),
          ]
            .sort((a, b) => (a.date < b.date ? 1 : -1))
            .slice(0, 10)
        : [];

      const activeTodayCount = todayApptsRows.filter((a) =>
        ['pending', 'approved', 'confirmed', 'rescheduled', 'in_progress'].includes(a.status),
      ).length;

      res.json({
        generatedAt: new Date().toISOString(),
        roleSlug: req.appUser?.roleSlug,
        metrics: {
          totalAnimals: canPatients ? Number(animalCountRes[0]?.value ?? 0) : null,
          todaysAppointments: canAppointments ? activeTodayCount : null,
          upcomingAppointments: canAppointments ? upcomingApptsRows.length : null,
          pendingAppointments: canAppointments ? Number(pendingApptCountRes[0]?.value ?? 0) : null,
          completedConsultations: canConsults ? Number(consultationsCountRes[0]?.value ?? 0) : null,
          todaysConsultations: canConsults ? todaysConsultsRows.length : null,
          onCallRequests: canAppointments ? onCallRows.length : null,
          vaccinationsDue: canVacc ? Number(vaccDueCountRes[0]?.value ?? 0) : null,
          dewormingsDue: canVacc ? Number(dewormDueCountRes[0]?.value ?? 0) : null,
          followUpsDue: canPatients || canConsults ? followUpRows.length : null,
          pendingLabOrders: canLab ? pendingLabRows.length : null,
          activeHospitalisations: canPatients ? activeHospRows.length : null,
          upcomingSurgeries: canConsults ? upcomingSurgeryRows.length : null,
          pendingCustomerApprovals: canApproveCustomers ? Number(pendingCustomersRes[0]?.value ?? 0) : null,
          unreadEnquiries: canAppointments || canCustomers ? unreadEnquiriesRows.length : null,
          totalCustomers: canCustomers || canApproveCustomers ? Number(totalCustomersRes[0]?.value ?? 0) : null,
          shopSalesCount: canSales ? shopSalesCount : null,
          shopSalesTotalUgx: canFinance || can('pos.transact') ? shopSalesTotalUgx : null,
          dailyRevenueUgx: canFinance ? salesToday.collectedUgx : null,
          monthlyRevenueUgx: canFinance ? salesMonth.collectedUgx : null,
          monthlyExpensesUgx: canExpenses ? salesMonth.expensesUgx : null,
          outstandingInvoicesCount: canFinance ? outstandingInvoicesCount : null,
          outstandingInvoicesTotalUgx: canFinance ? outstandingInvoicesTotalUgx : null,
          lowStockProducts: canInventory ? lowStockList.length : null,
          expiringMedicines: canInventory ? expiringList.length : null,
          pendingPrescriptions: canRx ? Number(pendingRxCountRes[0]?.value ?? 0) : null,
        },
        recentTransactions,
        recentActivity: recentActivityRows.map((row) => ({
          id: row.id,
          actorName: row.actorName,
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          summary: row.summary,
          createdAt: row.createdAt.toISOString(),
        })),
        lowStockList: lowStockList.slice(0, 8),
        expiringList: expiringList.slice(0, 8),
        upcomingVaccinations: vaccDueRows.map((v) => ({
          id: v.id,
          animalId: v.animalId,
          animalName: animalNameMap.get(v.animalId) ?? `Patient #${v.animalId}`,
          vaccineName: v.vaccineName,
          nextDueDate: v.nextDueDate ?? '',
        })),
        upcomingDewormingsList: dewormDueRows.map((d) => ({
          id: d.id,
          animalId: d.animalId,
          animalName: animalNameMap.get(d.animalId) ?? `Patient #${d.animalId}`,
          productName: d.productName,
          nextDueDate: d.nextDueDate ?? '',
        })),
        todaysAppointmentsList: todayApptsRows.map((a) => ({
          id: a.id,
          bookingRef: a.bookingRef,
          customerName: a.customerName,
          phone: a.phone,
          animalName: a.animalName,
          animalSpecies: a.animalSpecies,
          serviceType: a.serviceType,
          appointmentDate: a.appointmentDate,
          appointmentTime: a.appointmentTime,
          status: a.status,
          staffNotes: a.staffNotes,
        })),
        upcomingAppointmentsList: upcomingApptsRows.map((a) => ({
          id: a.id,
          bookingRef: a.bookingRef,
          customerName: a.customerName,
          phone: a.phone,
          animalName: a.animalName,
          animalSpecies: a.animalSpecies,
          serviceType: a.serviceType,
          appointmentDate: a.appointmentDate,
          appointmentTime: a.appointmentTime,
          status: a.status,
          staffNotes: a.staffNotes,
        })),
        pendingOnCallList: [...onCallRows]
          .sort((a, b) => {
            const rank: Record<string, number> = { emergency: 0, urgent: 1, soon: 2, routine: 3 };
            const diff = (rank[a.urgency] ?? 9) - (rank[b.urgency] ?? 9);
            if (diff !== 0) return diff;
            return b.createdAt.getTime() - a.createdAt.getTime();
          })
          .map((r) => ({
            id: r.id,
            referenceNumber: r.bookingRef ?? `REQ-${r.id}`,
            customerName: r.fullName,
            phone: r.phone,
            location: r.location,
            animalType: r.animalType,
            animalName: r.animalName,
            animalCount: r.animalCount,
            preferredContactMethod: r.preferredContactMethod,
            photoUrl: r.photoUrl,
            assignedToName: r.assignedToName,
            issueSummary: r.notes?.trim() || r.serviceType,
            status: r.status,
            urgency: r.urgency,
            preferredDate: r.preferredDate,
            createdAt: r.createdAt.toISOString(),
          })),
        unreadEnquiriesList: unreadEnquiriesRows.map((m) => ({
          id: m.id,
          senderName: m.fullName,
          phone: m.phone,
          email: m.email,
          subject: m.subject,
          message: m.message,
          status: m.status,
          createdAt: m.createdAt.toISOString(),
        })),
        pendingCustomerApprovalsList: pendingApprovalsRows.map((c) => ({
          id: c.id,
          fullName: c.fullName,
          phone: c.phone,
          location: c.location,
          approvalStatus: c.approvalStatus,
          registrationSource: c.registrationSource,
          createdAt: c.createdAt.toISOString(),
        })),
        todaysConsultationsList: todaysConsultsRows.map((c) => ({
          id: c.id,
          animalId: c.animalId,
          animalName: animalNameMap.get(c.animalId) ?? `Patient #${c.animalId}`,
          visitDate: c.visitDate,
          presentingComplaint: c.presentingComplaint,
          diagnosis: c.diagnosis,
          status: c.status,
          followUpDate: c.followUpDate,
        })),
        recentConsultationsList: recentConsultsRows.map((c) => ({
          id: c.id,
          animalId: c.animalId,
          animalName: animalNameMap.get(c.animalId) ?? `Patient #${c.animalId}`,
          visitDate: c.visitDate,
          presentingComplaint: c.presentingComplaint,
          diagnosis: c.diagnosis,
          status: c.status,
          followUpDate: c.followUpDate,
        })),
        followUpsList: followUpRows.map((f) => ({
          id: f.id,
          animalId: f.animalId,
          animalName: animalNameMap.get(f.animalId) ?? `Patient #${f.animalId}`,
          dueDate: f.dueDate,
          reason: f.reason,
          status: f.status,
        })),
        activeHospitalisationsList: activeHospRows.map((h) => ({
          id: h.id,
          animalId: h.animalId,
          animalName: animalNameMap.get(h.animalId) ?? `Patient #${h.animalId}`,
          wardOrCage: h.wardOrCage,
          reason: h.reason,
          admissionDate: h.admissionDate,
          monitoringNotes: h.monitoringNotes,
        })),
        upcomingSurgeriesList: upcomingSurgeryRows.map((s) => ({
          id: s.id,
          animalId: s.animalId,
          animalName: animalNameMap.get(s.animalId) ?? `Patient #${s.animalId}`,
          procedureName: s.procedureName,
          surgeryDate: s.surgeryDate,
          surgeonName: s.surgeonName,
          status: s.status,
        })),
        pendingLabOrdersList: pendingLabRows.map((l) => ({
          id: l.id,
          animalId: l.animalId,
          patientName: l.patientName,
          testType: l.testType,
          sampleType: l.sampleType,
          status: l.status,
          orderedDate: l.orderedDate,
        })),
        pendingRxList: pendingRxRows.map((r) => ({
          id: r.id,
          animalId: r.animalId,
          animalName: animalNameMap.get(r.animalId) ?? `Patient #${r.animalId}`,
          medicationName: r.medicationName,
          dosage: r.dosage,
          frequency: r.frequency,
          duration: r.duration,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
        })),
        pharmacySummary: canInventory || canSales
          ? {
              activeProductsCount: allProducts.length,
              expiredCount,
              suppliersCount: Number(suppliersCountRes[0]?.value ?? 0),
              pendingPurchasesCount: Number(pendingPurchasesCountRes[0]?.value ?? 0),
              returnsCount: Number(returnsCountRes[0]?.value ?? 0),
              dailySalesCount: canSales ? salesToday.invoiceCount : 0,
              dailySalesTotalUgx: canFinance || can('pos.transact') ? salesToday.netSalesUgx : null,
            }
          : null,
        adminSummary: canAdminSummary
          ? {
              totalStaffCount: Number(staffCountsRes[0]?.total ?? 0),
              activeStaffCount: Number(staffCountsRes[0]?.active ?? 0),
              rolesCount: Number(rolesCountRes[0]?.value ?? 0),
              activeSessionsCount: Number(activeSessionsRes[0]?.value ?? 0),
              syncLogsCount: Number(syncStatsRes[0]?.cnt ?? 0),
              lastSyncAt: syncStatsRes[0]?.lastAt ?? null,
              servicesCount: Number(servicesCountRes[0]?.value ?? 0),
              auditLogsCount: Number(auditCountRes[0]?.value ?? 0),
            }
          : null,
      });
    } catch (error) {
      console.error('Dashboard overview failed:', error);
      res.status(500).json({ error: 'Unable to load dashboard statistics.' });
    }
  },
);

// --- Live Notifications (permission-filtered per role) ---
router.get(
  '/dashboard/notifications',
  requireAuth,
  requirePermission('dashboard.view'),
  async (req: AuthRequest, res) => {
    try {
      const todayIso = clinicToday();
      const plus14Iso = addDaysIso(todayIso, 14);
      const plus30Iso = addDaysIso(todayIso, 30);

      const perms = new Set(req.appUser?.permissions ?? []);
      const isAdmin = req.appUser?.roleSlug === 'admin';
      const can = (p: string) => isAdmin || perms.has(p);

      const [
        pendingAppts,
        pendingOnCall,
        newMessages,
        activeProds,
        pendingRx,
        dueVacc,
        dueDeworm,
        pendingApprovals,
        dueFollowUps,
      ] = await Promise.all([
        can('appointments.view')
          ? db.select({ value: count() }).from(appointments).where(eq(appointments.status, 'pending'))
          : Promise.resolve([{ value: 0 }]),
        can('appointments.view')
          ? db
              .select({ value: count() })
              .from(serviceRequests)
              .where(and(eq(serviceRequests.requestKind, 'on_call'), eq(serviceRequests.status, 'pending')))
          : Promise.resolve([{ value: 0 }]),
        can('appointments.view') || can('customers.view')
          ? db.select({ value: count() }).from(contactMessages).where(eq(contactMessages.status, 'new'))
          : Promise.resolve([{ value: 0 }]),
        can('inventory.view') || can('pharmacy.view') || can('shop.view')
          ? db.select().from(products).where(eq(products.isActive, true)).limit(300)
          : Promise.resolve([]),
        can('prescriptions.view') || can('pharmacy.view')
          ? db.select({ value: count() }).from(prescriptions).where(eq(prescriptions.status, 'pending'))
          : Promise.resolve([{ value: 0 }]),
        can('vaccinations.view')
          ? db
              .select({ value: count() })
              .from(vaccinations)
              .where(and(lte(vaccinations.nextDueDate, plus14Iso), isLatestVaccination))
          : Promise.resolve([{ value: 0 }]),
        can('vaccinations.view')
          ? db
              .select({ value: count() })
              .from(dewormings)
              .where(and(lte(dewormings.nextDueDate, plus14Iso), isLatestDeworming))
          : Promise.resolve([{ value: 0 }]),
        can('customers.approve')
          ? db
              .select({ value: count() })
              .from(customers)
              .where(inArray(customers.approvalStatus, ['pending_approval', 'needs_info']))
          : Promise.resolve([{ value: 0 }]),
        can('patients.view') || can('consultations.view')
          ? db
              .select({ value: count() })
              .from(followUpVisits)
              .where(
                and(
                  inArray(followUpVisits.status, ['scheduled', 'missed']),
                  lte(followUpVisits.dueDate, plus14Iso),
                ),
              )
          : Promise.resolve([{ value: 0 }]),
      ]);

      const notifications: Array<{
        id: string;
        severity: 'info' | 'warning' | 'urgent';
        title: string;
        description: string;
        module: string;
        count: number;
      }> = [];

      const approvalCount = Number(pendingApprovals[0]?.value ?? 0);
      if (approvalCount > 0) {
        notifications.push({
          id: 'customer-approvals',
          severity: 'warning',
          title: 'Customer Approvals Pending',
          description: `${approvalCount} self-registered customer account(s) awaiting veterinarian review.`,
          module: 'customer_approvals',
          count: approvalCount,
        });
      }

      const onCallCount = Number(pendingOnCall[0]?.value ?? 0);
      if (onCallCount > 0) {
        notifications.push({
          id: 'on-call-pending',
          severity: 'urgent',
          title: 'Pending On-Call Requests',
          description: `${onCallCount} urgent veterinary request(s) awaiting review.`,
          module: 'appointments',
          count: onCallCount,
        });
      }

      const apptCount = Number(pendingAppts[0]?.value ?? 0);
      if (apptCount > 0) {
        notifications.push({
          id: 'appts-pending',
          severity: 'warning',
          title: 'Appointment Approvals Needed',
          description: `${apptCount} booking request(s) waiting for confirmation.`,
          module: 'appointments',
          count: apptCount,
        });
      }

      const expiringCount = activeProds.filter(
        (p) => Boolean(p.expiryDate) && p.expiryDate! <= plus30Iso,
      ).length;
      if (expiringCount > 0) {
        notifications.push({
          id: 'expiring-meds',
          severity: 'urgent',
          title: 'Medicines Expiring Soon',
          description: `${expiringCount} product(s) expire within 30 days or are expired.`,
          module: 'inventory',
          count: expiringCount,
        });
      }

      const lowStockCount = activeProds.filter((p) => p.stockQty <= p.reorderLevel).length;
      if (lowStockCount > 0) {
        notifications.push({
          id: 'low-stock',
          severity: 'warning',
          title: 'Low Stock Alert',
          description: `${lowStockCount} product(s) at or below reorder threshold.`,
          module: 'inventory',
          count: lowStockCount,
        });
      }

      const rxCount = Number(pendingRx[0]?.value ?? 0);
      if (rxCount > 0) {
        notifications.push({
          id: 'rx-pending',
          severity: 'info',
          title: 'Pending Prescriptions',
          description: `${rxCount} prescription(s) awaiting pharmacy dispensing.`,
          module: 'prescriptions',
          count: rxCount,
        });
      }

      const followUpCount = Number(dueFollowUps[0]?.value ?? 0);
      if (followUpCount > 0) {
        notifications.push({
          id: 'follow-ups-due',
          severity: 'warning',
          title: 'Follow-Up Visits Due',
          description: `${followUpCount} animal follow-up visit(s) due or missed.`,
          module: 'patients',
          count: followUpCount,
        });
      }

      const vaccCount = Number(dueVacc[0]?.value ?? 0);
      if (vaccCount > 0) {
        notifications.push({
          id: 'vacc-due',
          severity: 'info',
          title: 'Vaccinations Due Soon',
          description: `${vaccCount} vaccination(s) due within 14 days.`,
          module: 'vaccinations',
          count: vaccCount,
        });
      }

      const dewormCount = Number(dueDeworm[0]?.value ?? 0);
      if (dewormCount > 0) {
        notifications.push({
          id: 'deworm-due',
          severity: 'info',
          title: 'Deworming Reminders',
          description: `${dewormCount} deworming treatment(s) due within 14 days.`,
          module: 'vaccinations',
          count: dewormCount,
        });
      }

      const msgCount = Number(newMessages[0]?.value ?? 0);
      if (msgCount > 0) {
        notifications.push({
          id: 'contact-new',
          severity: 'info',
          title: 'Unread Customer Enquiries',
          description: `${msgCount} new message(s) from the website contact form.`,
          module: 'appointments',
          count: msgCount,
        });
      }

      res.json({
        notifications,
        totalCount: notifications.reduce((acc, n) => acc + n.count, 0),
      });
    } catch (error) {
      console.error('Notifications load failed:', error);
      res.status(500).json({ error: 'Unable to load notifications.' });
    }
  },
);

// --- Global Portal Search ---
router.get(
  '/dashboard/search',
  requireAuth,
  requirePermission('dashboard.view'),
  async (req: AuthRequest, res) => {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim().toLowerCase() : '';
    if (q.length < 2) {
      res.json({ results: [] });
      return;
    }
    const pattern = `%${q}%`;
    try {
      const perms = new Set(req.appUser?.permissions ?? []);
      const isAdmin = req.appUser?.roleSlug === 'admin';
      const can = (p: string) => isAdmin || perms.has(p);

      const results: Array<{
        module: string;
        title: string;
        subtitle: string;
        id: string;
        recordId: number;
        /** Text that finds this record in the list it belongs to. */
        term: string;
      }> = [];

      if (can('customers.view')) {
        const rows = await db
          .select({ id: customers.id, fullName: customers.fullName, phone: customers.phone })
          .from(customers)
          .where(
            sql`(lower(${customers.fullName}) like ${pattern} OR ${customers.phone} like ${pattern}) AND ${customers.approvalStatus} <> 'merged'`,
          )
          .limit(5);
        rows.forEach((r) =>
          results.push({
            module: 'customers',
            title: r.fullName,
            subtitle: `Client, ${r.phone}`,
            id: `c-${r.id}`,
            recordId: r.id,
            term: r.phone,
          }),
        );
      }

      if (can('patients.view')) {
        const rows = await db
          .select({ id: animals.id, tagOrName: animals.tagOrName, species: animals.species })
          .from(animals)
          .where(sql`lower(${animals.tagOrName}) like ${pattern} OR lower(${animals.species}) like ${pattern}`)
          .limit(5);
        rows.forEach((r) =>
          results.push({
            module: 'patients',
            title: r.tagOrName,
            subtitle: `Animal, ${r.species}`,
            id: `a-${r.id}`,
            recordId: r.id,
            term: r.tagOrName,
          }),
        );
      }

      if (can('appointments.view')) {
        const rows = await db
          .select({
            id: appointments.id,
            bookingRef: appointments.bookingRef,
            customerName: appointments.customerName,
            appointmentDate: appointments.appointmentDate,
          })
          .from(appointments)
          .where(
            sql`lower(${appointments.bookingRef}) like ${pattern} OR lower(${appointments.customerName}) like ${pattern}`,
          )
          .limit(5);
        rows.forEach((r) =>
          results.push({
            module: 'appointments',
            title: r.customerName,
            subtitle: `Booking ${r.bookingRef}, ${r.appointmentDate}`,
            id: `ap-${r.id}`,
            recordId: r.id,
            term: r.bookingRef ?? r.customerName,
          }),
        );
      }

      if (can('pharmacy.view') || can('shop.view') || can('inventory.view')) {
        const rows = await db
          .select({ id: products.id, name: products.name, sku: products.sku, stockQty: products.stockQty })
          .from(products)
          .where(sql`lower(${products.name}) like ${pattern} OR lower(${products.sku}) like ${pattern}`)
          .limit(5);
        rows.forEach((r) =>
          results.push({
            module: can('inventory.view') ? 'inventory' : can('pharmacy.view') ? 'pharmacy' : 'shop',
            title: r.name,
            subtitle: `Product ${r.sku}, ${r.stockQty} in stock`,
            id: `p-${r.id}`,
            recordId: r.id,
            term: r.name,
          }),
        );
      }

      res.json({ results });
    } catch (error) {
      console.error('Global search failed:', error);
      res.status(500).json({ error: 'Search unavailable.' });
    }
  },
);

// --- RBAC Roles & Permissions ---
router.get(
  '/admin/roles',
  requireAuth,
  requirePermission(['employees.view', 'roles.manage']),
  async (_req, res) => {
    try {
      await ensureBuiltinRoles();
      const roles = await db.select().from(rbacRoles).orderBy(rbacRoles.name);
      res.json({ roles, permissionCatalog: PERMISSION_CATALOG });
    } catch (error) {
      console.error('Failed to list roles:', error);
      res.status(500).json({ error: 'Unable to load roles.' });
    }
  },
);

const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9_]+$/, 'Slug must contain lowercase letters, numbers, and underscores only'),
  description: z.string().trim().max(300).optional().default(''),
  isStaff: z.boolean().optional().default(true),
  permissions: z.array(z.string()).default([]),
});

router.post(
  '/admin/roles',
  requireAuth,
  requirePermission('roles.manage'),
  async (req: AuthRequest, res) => {
    const parsed = createRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role definition.', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const safePerms = parsed.data.permissions.filter((p) => ALL_PERMISSION_KEYS.includes(p));
    if (req.appUser!.roleSlug !== 'admin') {
      const callerPerms = new Set(req.appUser!.permissions);
      const unauthorized = safePerms.filter((p) => !callerPerms.has(p));
      if (unauthorized.length > 0) {
        res.status(403).json({
          error: 'Only administrators can grant permissions that you do not hold yourself.',
        });
        return;
      }
    }
    try {
      const [created] = await db
        .insert(rbacRoles)
        .values({
          slug: parsed.data.slug,
          name: parsed.data.name,
          description: parsed.data.description,
          isSystem: false,
          isStaff: parsed.data.isStaff,
          permissions: safePerms,
        })
        .returning();

      await logStaffActivity({
        userId: req.appUser!.id,
        actorName: req.appUser!.fullName || req.appUser!.email,
        action: 'create_role',
        entityType: 'rbac_roles',
        entityId: created.slug,
        summary: `Created custom role "${created.name}" (${safePerms.length} permissions).`,
      });
      res.status(201).json({ role: created });
    } catch (error) {
      console.error('Create role failed:', error);
      res.status(500).json({ error: 'Unable to create role. Slug may already exist.' });
    }
  },
);

router.patch(
  '/admin/roles/:slug',
  requireAuth,
  requirePermission('roles.manage'),
  async (req: AuthRequest, res) => {
    const slug = req.params.slug;
    if (slug === 'admin') {
      res.status(400).json({ error: 'Administrator role permissions cannot be restricted.' });
      return;
    }
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80).optional(),
        description: z.string().trim().max(300).optional(),
        permissions: z.array(z.string()).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role update.' });
      return;
    }
    try {
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (parsed.data.name !== undefined) patch['name'] = parsed.data.name;
      if (parsed.data.description !== undefined) patch['description'] = parsed.data.description;
      if (parsed.data.permissions !== undefined) {
        const safePerms = parsed.data.permissions.filter((p) => ALL_PERMISSION_KEYS.includes(p));
        if (req.appUser!.roleSlug !== 'admin') {
          const callerPerms = new Set(req.appUser!.permissions);
          const unauthorized = safePerms.filter((p) => !callerPerms.has(p));
          if (unauthorized.length > 0) {
            res.status(403).json({
              error: 'Only administrators can grant permissions that you do not hold yourself.',
            });
            return;
          }
        }
        patch['permissions'] = safePerms;
      }
      const [updated] = await db
        .update(rbacRoles)
        .set(patch)
        .where(eq(rbacRoles.slug, slug))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Role not found.' });
        return;
      }
      await logStaffActivity({
        userId: req.appUser!.id,
        actorName: req.appUser!.fullName || req.appUser!.email,
        action: 'update_role',
        entityType: 'rbac_roles',
        entityId: slug,
        summary: `Updated permissions for role "${updated.name}".`,
      });
      res.json({ role: updated });
    } catch (error) {
      console.error('Update role failed:', error);
      res.status(500).json({ error: 'Unable to update role.' });
    }
  },
);

router.delete(
  '/admin/roles/:slug',
  requireAuth,
  requirePermission('roles.manage'),
  async (req: AuthRequest, res) => {
    const slug = req.params.slug;
    try {
      const existing = await db.select().from(rbacRoles).where(eq(rbacRoles.slug, slug)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'Role not found.' });
        return;
      }
      if (existing[0].isSystem) {
        res.status(400).json({ error: 'Built-in system roles cannot be deleted.' });
        return;
      }
      const assigned = await db
        .select({ value: count() })
        .from(users)
        .where(eq(users.roleSlug, slug));
      if (Number(assigned[0]?.value ?? 0) > 0) {
        res.status(409).json({ error: 'Reassign users out of this role before deleting it.' });
        return;
      }
      await db.delete(rbacRoles).where(eq(rbacRoles.slug, slug));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete role failed:', error);
      res.status(500).json({ error: 'Unable to delete role.' });
    }
  },
);

// --- Staff Management (Registration, Activation, Role Assignment) ---
router.get(
  '/admin/staff',
  requireAuth,
  requirePermission('employees.view'),
  async (_req, res) => {
    try {
      await ensureBuiltinRoles();
      const [userRows, roleRows] = await Promise.all([
        db.select().from(users).orderBy(desc(users.createdAt)).limit(200),
        db.select().from(rbacRoles),
      ]);
      const roleMap = new Map(roleRows.map((r) => [r.slug, r]));
      res.json({
        staff: userRows.map((u) => {
          const roleObj = roleMap.get(u.roleSlug) ?? roleMap.get(u.role);
          return {
            id: u.id,
            uid: u.uid,
            email: u.email,
            fullName: u.fullName,
            phone: u.phone,
            role: u.role,
            roleSlug: u.roleSlug,
            roleName: roleObj?.name ?? u.role,
            jobTitle: u.jobTitle,
            isActive: u.isActive,
            isStaff: roleObj ? roleObj.isStaff : u.role !== 'customer',
            lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
            deactivatedAt: u.deactivatedAt?.toISOString() ?? null,
            createdAt: u.createdAt.toISOString(),
          };
        }),
      });
    } catch (error) {
      console.error('Failed to list staff:', error);
      res.status(500).json({ error: 'Unable to load staff directory.' });
    }
  },
);

/** Stops a staff manager from handing out more access than they have. */
function mayAssignRole(req: AuthRequest, role: { slug: string; permissions: string[] }): boolean {
  const me = req.appUser!;
  if (me.roleSlug === 'admin') return true;
  return role.slug !== 'admin' && role.permissions.every((p) => me.permissions.includes(p));
}

// A later dose of the same product replaces the earlier reminder; otherwise it stays overdue forever.
const isLatestVaccination = sql`not exists (
  select 1 from vaccinations later where later.animal_id = ${vaccinations.animalId}
    and lower(later.vaccine_name) = lower(${vaccinations.vaccineName})
    and later.date_administered > ${vaccinations.dateAdministered})`;
const isLatestDeworming = sql`not exists (
  select 1 from dewormings later where later.animal_id = ${dewormings.animalId}
    and later.date_administered > ${dewormings.dateAdministered})`;

const registerStaffSchema = z.object({
  email: z.string().trim().email('Valid email required').max(160),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional().default(''),
  roleSlug: z.string().trim().min(2).max(60),
  jobTitle: z.string().trim().max(120).optional().default(''),
  temporaryPassword: z
    .string()
    .min(8, 'Temporary password must be at least 8 characters')
    .max(128)
    .optional()
    .or(z.literal('')),
});

router.post(
  '/admin/staff',
  requireAuth,
  requirePermission('employees.manage'),
  async (req: AuthRequest, res) => {
    const parsed = registerStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid staff details.', issues: parsed.error.flatten().fieldErrors });
      return;
    }

    const data = parsed.data;
    const cleanEmail = data.email.toLowerCase();
    try {
      await ensureBuiltinRoles();
      const roleCheck = await db
        .select()
        .from(rbacRoles)
        .where(eq(rbacRoles.slug, data.roleSlug))
        .limit(1);
      if (roleCheck.length === 0) {
        res.status(400).json({ error: 'Selected role does not exist.' });
        return;
      }
      if (!mayAssignRole(req, roleCheck[0])) {
        res.status(403).json({ error: 'You can only assign roles whose permissions you hold yourself.' });
        return;
      }

      let firebaseUid = `pending:${cleanEmail}`;
      let authNotice =
        'Account pre-authorised. The staff member can sign in with Google using this email to activate access.';

      if (data.temporaryPassword) {
        try {
          const existingAuth = await adminAuth.getUserByEmail(cleanEmail).catch(() => null);
          if (existingAuth) {
            firebaseUid = existingAuth.uid;
            await adminAuth.updateUser(existingAuth.uid, {
              disabled: false,
              displayName: data.fullName,
            });
            authNotice = 'Existing account linked and assigned the selected role.';
          } else {
            const createdAuth = await adminAuth.createUser({
              email: cleanEmail,
              password: data.temporaryPassword,
              displayName: data.fullName,
              // The administrator vouches for this address and hands over the password.
              emailVerified: true,
            });
            firebaseUid = createdAuth.uid;
            authNotice =
              'Email/password account created. Share credentials securely and ask the user to change their password via Password Recovery.';
          }
        } catch (authErr) {
          console.error('Firebase createUser fallback to pre-authorised email:', authErr);
          authNotice =
            'Role saved in database. Enable Email/Password auth in Firebase Console for direct password sign-in, or let the user sign in with Google using this exact email.';
        }
      } else {
        const existingAuth = await adminAuth.getUserByEmail(cleanEmail).catch(() => null);
        if (existingAuth) {
          firebaseUid = existingAuth.uid;
        }
      }

      const existingDb = await db
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${cleanEmail}`)
        .limit(1);

      const legacyRole = mapSlugToLegacyEnum(data.roleSlug);
      let userRow;
      if (existingDb.length > 0) {
        if (existingDb[0].roleSlug === 'admin' && req.appUser!.roleSlug !== 'admin') {
          res.status(403).json({ error: 'Only an administrator can modify an Administrator account.' });
          return;
        }
        const [updated] = await db
          .update(users)
          .set({
            uid: existingDb[0].uid.startsWith('pending:') ? firebaseUid : existingDb[0].uid,
            fullName: data.fullName,
            phone: data.phone,
            role: legacyRole,
            roleSlug: data.roleSlug,
            jobTitle: data.jobTitle,
            isActive: true,
            deactivatedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(users.id, existingDb[0].id))
          .returning();
        userRow = updated;
      } else {
        const [inserted] = await db
          .insert(users)
          .values({
            uid: firebaseUid,
            email: cleanEmail,
            fullName: data.fullName,
            phone: data.phone,
            role: legacyRole,
            roleSlug: data.roleSlug,
            jobTitle: data.jobTitle,
            isActive: true,
          })
          .returning();
        userRow = inserted;
      }

      await logStaffActivity({
        userId: req.appUser!.id,
        actorName: req.appUser!.fullName || req.appUser!.email,
        action: 'register_staff',
        entityType: 'users',
        entityId: userRow.id,
        summary: `Registered ${userRow.fullName} (${userRow.email}) as ${roleCheck[0].name}.`,
      });

      res.status(201).json({ staff: userRow, notice: authNotice });
    } catch (error) {
      console.error('Staff registration failed:', error);
      res.status(500).json({ error: 'Unable to register staff member.' });
    }
  },
);

router.patch(
  '/admin/staff/:id',
  requireAuth,
  requirePermission('employees.manage'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid staff ID.' });
      return;
    }

    const parsed = z
      .object({
        fullName: z.string().trim().min(2).max(120).optional(),
        phone: z.string().trim().max(30).optional(),
        jobTitle: z.string().trim().max(120).optional(),
        roleSlug: z.string().trim().min(2).max(60).optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload.' });
      return;
    }

    try {
      const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (existingRows.length === 0) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const target = existingRows[0];
      if (target.roleSlug === 'admin' && req.appUser!.roleSlug !== 'admin') {
        res.status(403).json({ error: 'Only an administrator can modify an Administrator account.' });
        return;
      }
      if (parsed.data.roleSlug === 'admin' && req.appUser!.roleSlug !== 'admin') {
        res.status(403).json({ error: 'Only an administrator can assign the Administrator role.' });
        return;
      }
      if (target.id === req.appUser!.id && parsed.data.isActive === false) {
        res.status(400).json({ error: 'You cannot deactivate your own active administrator account.' });
        return;
      }

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (parsed.data.fullName !== undefined) patch['fullName'] = parsed.data.fullName;
      if (parsed.data.phone !== undefined) patch['phone'] = parsed.data.phone;
      if (parsed.data.jobTitle !== undefined) patch['jobTitle'] = parsed.data.jobTitle;
      if (parsed.data.roleSlug !== undefined) {
        const roleCheck = await db
          .select()
          .from(rbacRoles)
          .where(eq(rbacRoles.slug, parsed.data.roleSlug))
          .limit(1);
        if (roleCheck.length === 0) {
          res.status(400).json({ error: 'Selected role does not exist.' });
          return;
        }
        if (!mayAssignRole(req, roleCheck[0])) {
          res.status(403).json({ error: 'You can only assign roles whose permissions you hold yourself.' });
          return;
        }
        if (target.id === req.appUser!.id && target.roleSlug !== parsed.data.roleSlug) {
          res.status(400).json({ error: 'Ask another administrator to change your own role.' });
          return;
        }
        patch['roleSlug'] = parsed.data.roleSlug;
        patch['role'] = mapSlugToLegacyEnum(parsed.data.roleSlug);
      }
      if (parsed.data.isActive !== undefined) {
        patch['isActive'] = parsed.data.isActive;
        patch['deactivatedAt'] = parsed.data.isActive ? null : new Date();
        if (!target.uid.startsWith('pending:')) {
          await adminAuth
            .updateUser(target.uid, { disabled: !parsed.data.isActive })
            .catch(() => null);
          if (!parsed.data.isActive) {
            await adminAuth.revokeRefreshTokens(target.uid).catch(() => null);
            await db
              .update(userSessions)
              .set({ isRevoked: true, revokedAt: new Date() })
              .where(eq(userSessions.userId, target.id));
          }
        }
      }

      const [updated] = await db.update(users).set(patch).where(eq(users.id, id)).returning();
      await logStaffActivity({
        userId: req.appUser!.id,
        actorName: req.appUser!.fullName || req.appUser!.email,
        action: parsed.data.isActive === false ? 'deactivate_staff' : 'update_staff',
        entityType: 'users',
        entityId: updated.id,
        summary: `Updated account for ${updated.fullName || updated.email} (role: ${updated.roleSlug}, active: ${updated.isActive}).`,
      });
      res.json({ staff: updated });
    } catch (error) {
      console.error('Update staff failed:', error);
      res.status(500).json({ error: 'Unable to update staff account.' });
    }
  },
);

// --- Session & Device Management ---
router.get('/auth/sessions', requireAuth, async (req: AuthRequest, res) => {
  const canManageAll =
    req.appUser!.roleSlug === 'admin' || req.appUser!.permissions.includes('devices.manage');
  try {
    const [sessionRows, deviceRows, allUsers] = await Promise.all([
      canManageAll
        ? db.select().from(userSessions).orderBy(desc(userSessions.lastSeenAt)).limit(100)
        : db
            .select()
            .from(userSessions)
            .where(eq(userSessions.userId, req.appUser!.id))
            .orderBy(desc(userSessions.lastSeenAt))
            .limit(30),
      canManageAll
        ? db.select().from(userDevices).orderBy(desc(userDevices.lastSeenAt)).limit(100)
        : db
            .select()
            .from(userDevices)
            .where(eq(userDevices.userId, req.appUser!.id))
            .orderBy(desc(userDevices.lastSeenAt))
            .limit(30),
      db.select({ id: users.id, email: users.email, fullName: users.fullName }).from(users),
    ]);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    res.json({
      currentDeviceId: req.appUser!.deviceId,
      sessions: sessionRows.map((s) => ({
        ...s,
        userEmail: userMap.get(s.userId)?.email ?? '',
        userName: userMap.get(s.userId)?.fullName ?? '',
        lastSeenAt: s.lastSeenAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
      })),
      devices: deviceRows.map((d) => ({
        ...d,
        userEmail: userMap.get(d.userId)?.email ?? '',
        userName: userMap.get(d.userId)?.fullName ?? '',
        lastSeenAt: d.lastSeenAt.toISOString(),
        createdAt: d.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Load sessions/devices failed:', error);
    res.status(500).json({ error: 'Unable to load sessions and devices.' });
  }
});

router.post('/auth/sessions/:id/revoke', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  const canManageAll =
    req.appUser!.roleSlug === 'admin' || req.appUser!.permissions.includes('devices.manage');
  try {
    const existing = await db.select().from(userSessions).where(eq(userSessions.id, id)).limit(1);
    if (existing.length === 0) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (existing[0].userId !== req.appUser!.id && !canManageAll) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    await db.update(userSessions).set({ isRevoked: true, revokedAt: new Date() }).where(eq(userSessions.id, id));
    await logStaffActivity({
      userId: req.appUser!.id,
      actorName: req.appUser!.fullName || req.appUser!.email,
      action: 'revoke_session',
      entityType: 'user_sessions',
      entityId: id,
      summary: `Revoked session on device ${existing[0].deviceLabel}.`,
    });
    res.json({ revoked: true });
  } catch (error) {
    console.error('Revoke session failed:', error);
    res.status(500).json({ error: 'Unable to revoke session.' });
  }
});

router.patch('/auth/devices/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  const parsed = z
    .object({
      deviceLabel: z.string().trim().min(2).max(100).optional(),
      isTrusted: z.boolean().optional(),
      isBlocked: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid device update.' });
    return;
  }
  const canManageAll =
    req.appUser!.roleSlug === 'admin' || req.appUser!.permissions.includes('devices.manage');
  try {
    const existing = await db.select().from(userDevices).where(eq(userDevices.id, id)).limit(1);
    if (existing.length === 0) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    if (existing[0].userId !== req.appUser!.id && !canManageAll) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (parsed.data.deviceLabel !== undefined) patch['deviceLabel'] = parsed.data.deviceLabel;
    if (parsed.data.isTrusted !== undefined && canManageAll) patch['isTrusted'] = parsed.data.isTrusted;
    if (parsed.data.isBlocked !== undefined && canManageAll) {
      patch['isBlocked'] = parsed.data.isBlocked;
      if (parsed.data.isBlocked) {
        await db
          .update(userSessions)
          .set({ isRevoked: true, revokedAt: new Date() })
          .where(
            and(
              eq(userSessions.userId, existing[0].userId),
              eq(userSessions.deviceId, existing[0].deviceId),
            ),
          );
      }
    }
    const [updated] = await db.update(userDevices).set(patch).where(eq(userDevices.id, id)).returning();
    res.json({ device: updated });
  } catch (error) {
    console.error('Update device failed:', error);
    res.status(500).json({ error: 'Unable to update device.' });
  }
});

// --- Live Operational Modules (Real Database Records) ---
router.get('/portal/customers', requireAuth, requirePermission('customers.view'), async (_req, res) => {
  const rows = await db
    .select()
    .from(customers)
    .where(ne(customers.approvalStatus, 'merged'))
    .orderBy(desc(customers.createdAt))
    .limit(500);
  res.json({ items: rows });
});

router.post('/portal/customers', requireAuth, requirePermission('customers.manage'), async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      fullName: z.string().trim().min(2).max(120),
      phone: z.string().trim().min(7).max(30),
      email: z.string().trim().email().optional().or(z.literal('')).nullable(),
      location: z.string().trim().max(200).optional().default(''),
      customerType: z.enum(['individual', 'farm', 'commercial']).optional().default('individual'),
      notes: z.string().trim().max(1000).optional().nullable(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please fill customer name and phone.' });
    return;
  }
  const [created] = await db
    .insert(customers)
    .values({
      fullName: parsed.data.fullName,
      phone: parsed.data.phone,
      email: parsed.data.email || null,
      location: parsed.data.location,
      customerType: parsed.data.customerType,
      notes: parsed.data.notes || null,
    })
    .returning();
  await logStaffActivity({
    userId: req.appUser!.id,
    actorName: req.appUser!.fullName || req.appUser!.email,
    action: 'create_customer',
    entityType: 'customers',
    entityId: created.id,
    summary: `Registered customer ${created.fullName}.`,
  });
  res.status(201).json({ item: created });
});

router.patch('/portal/customers/:id', requireAuth, requirePermission('customers.manage'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  const parsed = z
    .object({
      fullName: z.string().trim().min(2).max(120).optional(),
      phone: z.string().trim().min(7).max(30).optional(),
      email: z.string().trim().email().optional().or(z.literal('')).nullable(),
      location: z.string().trim().max(200).optional(),
      customerType: z.enum(['individual', 'farm', 'commercial']).optional(),
      notes: z.string().trim().max(1000).optional().nullable(),
      baseVersion: z.number().int().positive().optional(),
    })
    .safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid customer details.' });
    return;
  }
  try {
    const [current] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!current) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    if (parsed.data.baseVersion !== undefined && parsed.data.baseVersion < current.version) {
      res.status(409).json({
        error: `Customer record was modified on another device (current version v${current.version}). Refresh before saving.`,
        currentVersion: current.version,
      });
      return;
    }
    const patch: Record<string, unknown> = {
      version: current.version + 1,
      updatedAt: new Date(),
    };
    if (parsed.data.fullName !== undefined) patch['fullName'] = parsed.data.fullName;
    if (parsed.data.phone !== undefined) patch['phone'] = parsed.data.phone;
    if (parsed.data.email !== undefined) patch['email'] = parsed.data.email || null;
    if (parsed.data.location !== undefined) patch['location'] = parsed.data.location;
    if (parsed.data.customerType !== undefined) patch['customerType'] = parsed.data.customerType;
    if (parsed.data.notes !== undefined) patch['notes'] = parsed.data.notes || null;

    const [updated] = await db
      .update(customers)
      .set(patch)
      .where(eq(customers.id, id))
      .returning();

    await logStaffActivity({
      userId: req.appUser!.id,
      actorName: req.appUser!.fullName || req.appUser!.email,
      action: 'update_customer',
      entityType: 'customers',
      entityId: id,
      summary: `Updated customer ${updated.fullName} (v${updated.version}).`,
    });

    res.json({ item: updated });
  } catch (err) {
    console.error('Update customer failed:', err);
    res.status(500).json({ error: 'Unable to update customer.' });
  }
});

router.get('/portal/patients', requireAuth, requirePermission('patients.view'), async (_req, res) => {
  const rows = await db.select().from(animals).orderBy(desc(animals.createdAt)).limit(150);
  res.json({ items: rows });
});

router.get('/portal/consultations', requireAuth, requirePermission('consultations.view'), async (_req, res) => {
  const rows = await db.select().from(consultations).orderBy(desc(consultations.createdAt)).limit(100);
  res.json({ items: rows });
});

router.get('/portal/prescriptions', requireAuth, requirePermission('prescriptions.view'), async (_req, res) => {
  const rows = await db.select().from(prescriptions).orderBy(desc(prescriptions.createdAt)).limit(100);
  res.json({ items: rows });
});

router.patch(
  '/portal/prescriptions/:id',
  requireAuth,
  requirePermission('prescriptions.manage'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const parsed = z.object({ status: z.enum(['pending', 'cancelled']) }).safeParse(req.body);
    if (!Number.isInteger(id) || !parsed.success) {
      res.status(400).json({
        error:
          req.body?.status === 'dispensed'
            ? 'Use the audited clinic or pharmacy dispensing endpoint to dispense prescriptions and log stock deductions.'
            : 'Invalid prescription status update.',
      });
      return;
    }
    const [updated] = await db
      .update(prescriptions)
      .set({ status: parsed.data.status, version: sql`${prescriptions.version} + 1` })
      .where(and(eq(prescriptions.id, id), inArray(prescriptions.status, ['pending', 'cancelled'])))
      .returning();
    if (!updated) {
      res.status(409).json({ error: 'Only a pending or cancelled prescription can be changed here.' });
      return;
    }
    await logStaffActivity({
      userId: req.appUser!.id,
      actorName: req.appUser!.fullName || req.appUser!.email,
      action: 'update_prescription',
      entityType: 'prescriptions',
      entityId: id,
      summary: `Marked prescription #${id} (${updated.medicationName}) as ${updated.status}.`,
    });
    res.json({ item: updated });
  },
);

router.get('/portal/vaccinations', requireAuth, requirePermission('vaccinations.view'), async (_req, res) => {
  const rows = await db.select().from(vaccinations).orderBy(desc(vaccinations.dateAdministered)).limit(100);
  res.json({ items: rows });
});

router.get('/portal/laboratory', requireAuth, requirePermission('laboratory.view'), async (_req, res) => {
  const rows = await db.select().from(labOrders).orderBy(desc(labOrders.createdAt)).limit(100);
  res.json({ items: rows });
});

router.post('/portal/laboratory', requireAuth, requirePermission('laboratory.manage'), async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      patientName: z.string().trim().min(2).max(120),
      testType: z.string().trim().min(2).max(160),
      sampleType: z.string().trim().min(2).max(80).default('Blood'),
      orderedDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid laboratory order fields.' });
    return;
  }
  const [created] = await db
    .insert(labOrders)
    .values({
      patientName: parsed.data.patientName,
      testType: parsed.data.testType,
      sampleType: parsed.data.sampleType,
      orderedDate: parsed.data.orderedDate,
      orderedByUserId: req.appUser!.id,
    })
    .returning();
  await logStaffActivity({
    userId: req.appUser!.id,
    actorName: req.appUser!.fullName || req.appUser!.email,
    action: 'create_lab_order',
    entityType: 'lab_orders',
    entityId: created.id,
    summary: `Ordered ${created.testType} for ${created.patientName}.`,
  });
  res.status(201).json({ item: created });
});

router.get('/portal/suppliers', requireAuth, requirePermission('suppliers.view'), async (_req, res) => {
  const rows = await db.select().from(suppliers).orderBy(desc(suppliers.createdAt)).limit(100);
  res.json({ items: rows });
});

router.post('/portal/suppliers', requireAuth, requirePermission('suppliers.manage'), async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(140),
      contactPerson: z.string().trim().max(120).optional().default(''),
      phone: z.string().trim().min(7).max(30),
      email: z.string().trim().email().optional().or(z.literal('')).nullable(),
      location: z.string().trim().max(180).optional().default(''),
      category: z.string().trim().max(100).optional().default('Veterinary supplies'),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid supplier details.' });
    return;
  }
  const [created] = await db
    .insert(suppliers)
    .values({
      name: parsed.data.name,
      contactPerson: parsed.data.contactPerson,
      phone: parsed.data.phone,
      email: parsed.data.email || null,
      location: parsed.data.location,
      category: parsed.data.category,
    })
    .returning();
  await logStaffActivity({
    userId: req.appUser!.id,
    actorName: req.appUser!.fullName || req.appUser!.email,
    action: 'create_supplier',
    entityType: 'suppliers',
    entityId: created.id,
    summary: `Added supplier ${created.name}.`,
  });
  res.status(201).json({ item: created });
});

router.get('/portal/purchases', requireAuth, requirePermission('purchases.view'), async (_req, res) => {
  const [pRows, sRows] = await Promise.all([
    db.select().from(purchases).orderBy(desc(purchases.createdAt)).limit(100),
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers),
  ]);
  const sMap = new Map(sRows.map((s) => [s.id, s.name]));
  res.json({
    items: pRows.map((p) => ({
      ...p,
      supplierName: p.supplierId ? (sMap.get(p.supplierId) ?? null) : null,
    })),
  });
});

router.get('/portal/farms', requireAuth, requirePermission('farms.view'), async (_req, res) => {
  const [farmRows, visitRows] = await Promise.all([
    db.select().from(farms).orderBy(desc(farms.createdAt)).limit(100),
    db.select().from(farmVisits).orderBy(desc(farmVisits.visitDate)).limit(50),
  ]);
  res.json({ farms: farmRows, visits: visitRows });
});

router.get('/portal/finance', requireAuth, requirePermission('finance.view'), async (_req, res) => {
  const [invRows, expRows, totals, owed] = await Promise.all([
    db.select().from(invoices).orderBy(desc(invoices.createdAt)).limit(100),
    db.select().from(expenses).orderBy(desc(expenses.expenseDate)).limit(100),
    periodTotals('0001-01-01', '9999-12-31'),
    db.select({ total: sql<string>`coalesce(sum(${invoices.outstandingUgx}), 0)` }).from(invoices),
  ]);
  res.json({
    summary: {
      totalInvoicedUgx: totals.netSalesUgx + totals.taxUgx,
      totalCollectedUgx: totals.collectedUgx,
      outstandingUgx: Number(owed[0].total),
      totalExpensesUgx: totals.expensesUgx,
      netCashflowUgx: totals.collectedUgx - totals.expensesUgx,
    },
    invoices: invRows,
    expenses: expRows,
  });
});

router.get('/portal/expenses', requireAuth, requirePermission('expenses.view'), async (_req, res) => {
  const rows = await db.select().from(expenses).orderBy(desc(expenses.expenseDate)).limit(120);
  res.json({ items: rows });
});

router.post('/portal/expenses', requireAuth, requirePermission('expenses.manage'), async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      expenseDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
      category: z.string().trim().min(2).max(80),
      description: z.string().trim().min(2).max(300),
      amountUgx: z.coerce.number().positive(),
      paymentMethod: z.string().trim().min(2).max(40).default('cash'),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid expense details.' });
    return;
  }
  const isElectronic = ['mtn_momo', 'airtel_money', 'bank', 'card'].includes(parsed.data.paymentMethod);
  const datePart = parsed.data.expenseDate.replace(/-/g, '').slice(2);
  const refSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const [created] = await db
    .insert(expenses)
    .values({
      referenceNumber: `EXP-${datePart}-${refSuffix}`,
      expenseDate: parsed.data.expenseDate,
      category: parsed.data.category,
      description: parsed.data.description,
      amountUgx: String(parsed.data.amountUgx),
      paymentMethod: parsed.data.paymentMethod,
      verificationStatus: isElectronic ? 'unverified' : 'verified',
      recordedByName: req.appUser!.fullName || req.appUser!.email,
      recordedByUserId: req.appUser!.id,
    })
    .returning();
  await logStaffActivity({
    userId: req.appUser!.id,
    actorName: req.appUser!.fullName || req.appUser!.email,
    action: 'create_expense',
    entityType: 'expenses',
    entityId: created.id,
    summary: `Recorded expense "${created.description}" (UGX ${Number(created.amountUgx).toLocaleString()}).`,
  });
  res.status(201).json({ item: created });
});

router.get('/portal/inventory', requireAuth, requirePermission('inventory.view'), async (_req, res) => {
  const todayIso = clinicToday();
  const plus30Iso = addDaysIso(todayIso, 30);
  const rows = await db.select().from(products).orderBy(products.name).limit(250);
  res.json({
    items: rows.map((p) => ({
      ...p,
      isLowStock: p.stockQty <= p.reorderLevel,
      isExpired: Boolean(p.expiryDate) && p.expiryDate! < todayIso,
      isExpiringSoon: Boolean(p.expiryDate) && p.expiryDate! >= todayIso && p.expiryDate! <= plus30Iso,
    })),
  });
});

export default router;
