/**
 * @fileoverview Shows the screen for one portal module. Each screen's code is loaded the
 * first time it is opened. Query parameters: `tab` (which tab), `animal` (which animal) and
 * `q` (text to search for).
 */
import { lazy } from 'react';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { Link, navigate, useLocation } from '@/src/lib/router.tsx';
import { portalPath } from '@/src/config/portal-modules.ts';
import { cn } from '@/src/lib/utils.ts';

const CmsManager = lazy(() => import('./CmsManager.tsx').then((m) => ({ default: m.CmsManager })));
const AppointmentsManager = lazy(() => import('./AppointmentsManager.tsx').then((m) => ({ default: m.AppointmentsManager })));
const DashboardHome = lazy(() => import('./DashboardHome.tsx').then((m) => ({ default: m.DashboardHome })));
const EmployeesRbacManager = lazy(() => import('./EmployeesRbacManager.tsx').then((m) => ({ default: m.EmployeesRbacManager })));
const CustomersModule = lazy(() => import('./OperationalModules.tsx').then((m) => ({ default: m.CustomersModule })));
const SettingsModule = lazy(() => import('./OperationalModules.tsx').then((m) => ({ default: m.SettingsModule })));
const FarmVisitsManager = lazy(() => import('./FarmVisitsManager.tsx').then((m) => ({ default: m.FarmVisitsManager })));
const CustomerApprovalsManager = lazy(() => import('./CustomerApprovalsManager.tsx').then((m) => ({ default: m.CustomerApprovalsManager })));
const OfflineSyncCenter = lazy(() => import('./OfflineSyncCenter.tsx').then((m) => ({ default: m.OfflineSyncCenter })));
const NotificationCenter = lazy(() => import('@/src/components/notifications/NotificationCenter.tsx').then((m) => ({ default: m.NotificationCenter })));
const FinanceHub = lazy(() => import('./FinanceHub.tsx').then((m) => ({ default: m.FinanceHub })));
const FinanceExpensesManager = lazy(() => import('./ExpensesCashReports.tsx').then((m) => ({ default: m.FinanceExpensesManager })));
const FinancialReportsView = lazy(() => import('./ExpensesCashReports.tsx').then((m) => ({ default: m.FinancialReportsView })));
const PatientsClinicManager = lazy(() => import('./PatientsClinicManager.tsx').then((m) => ({ default: m.PatientsClinicManager })));
const ClinicLaboratoryManager = lazy(() => import('./ClinicalWorkflows.tsx').then((m) => ({ default: m.ClinicLaboratoryManager })));
const ConsultationsManager = lazy(() => import('./ClinicalWorkflows.tsx').then((m) => ({ default: m.ConsultationsManager })));
const PrescriptionsManager = lazy(() => import('./ClinicalWorkflows.tsx').then((m) => ({ default: m.PrescriptionsManager })));
const SurgeryHospitalisationManager = lazy(() => import('./ClinicalWorkflows.tsx').then((m) => ({ default: m.SurgeryHospitalisationManager })));
const VaccinationsDewormingManager = lazy(() => import('./ClinicalWorkflows.tsx').then((m) => ({ default: m.VaccinationsDewormingManager })));
const PosTerminal = lazy(() => import('./PosTerminal.tsx').then((m) => ({ default: m.PosTerminal })));
const PharmacyCatalogBatches = lazy(() => import('./PharmacyCatalogBatches.tsx').then((m) => ({ default: m.PharmacyCatalogBatches })));
const InventoryLedgerManager = lazy(() => import('./InventorySuppliersReports.tsx').then((m) => ({ default: m.InventoryLedgerManager })));
const PharmacyReportsView = lazy(() => import('./InventorySuppliersReports.tsx').then((m) => ({ default: m.PharmacyReportsView })));
const SuppliersPurchasesManager = lazy(() => import('./InventorySuppliersReports.tsx').then((m) => ({ default: m.SuppliersPurchasesManager })));
const AnalyticsHub = lazy(() => import('./AnalyticsHub.tsx').then((m) => ({ default: m.AnalyticsHub })));
const RegisterReports = lazy(() => import('./RegisterReports.tsx').then((m) => ({ default: m.RegisterReports })));
const FollowUpsRemindersPanel = lazy(() => import('./FollowUpsRemindersPanel.tsx').then((m) => ({ default: m.FollowUpsRemindersPanel })));
const FeedbackManager = lazy(() => import('./FeedbackManager.tsx').then((m) => ({ default: m.FeedbackManager })));

const APPOINTMENT_TABS = ['appointments', 'on_call', 'messages'] as const;

const REPORT_TABS = [
  ['financial', 'Money'],
  ['pharmacy', 'Pharmacy and stock'],
  ['analytics', 'Overview'],
  ['clinic', 'Clinic work'],
] as const;

function ReportsHome({ tab }: { tab: string | null }) {
  const active = REPORT_TABS.find(([id]) => id === tab)?.[0] ?? 'financial';
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">Reports</h1>
        <nav aria-label="Report type" className="inline-flex flex-wrap rounded-md border border-sage-200 bg-white p-1">
          {REPORT_TABS.map(([id, label]) => (
            <Link
              key={id}
              to={portalPath('reports', { tab: id })}
              aria-current={id === active ? 'page' : undefined}
              className={cn(
                'rounded px-3 py-1.5 text-sm font-medium transition-colors',
                id === active ? 'bg-forest-800 text-white' : 'text-ink-700 hover:bg-sage-100',
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>
      {active === 'financial' ? <FinancialReportsView /> : active === 'pharmacy' ? <PharmacyReportsView /> : active === 'clinic' ? <RegisterReports /> : <AnalyticsHub />}
    </div>
  );
}

export function PortalModuleView({
  moduleId,
  isOnline,
  onUnreadCountChange,
  onPendingApprovalsChange,
}: {
  moduleId: string;
  isOnline: boolean;
  onUnreadCountChange: (count: number) => void;
  onPendingApprovalsChange: (count: number) => void;
}) {
  const { hasPermission } = useAuth();
  const { params } = useLocation();
  const animalId = Number(params.get('animal')) || null;
  const search = params.get('q') ?? '';
  const openAnimal = (id: number) => navigate(portalPath('patients', { animal: id }));

  switch (moduleId) {
    case 'dashboard':
      return (
        <DashboardHome
          isOnline={isOnline}
          onSelectModule={(m, opts) => navigate(portalPath(m, { tab: opts?.subTab ?? opts?.reportsTab }))}
          onOpenAnimal={openAnimal}
        />
      );
    case 'appointments':
      return (
        <AppointmentsManager
          isOnline={isOnline}
          canManage={hasPermission('appointments.manage')}
          initialSubTab={APPOINTMENT_TABS.find((tab) => tab === params.get('tab'))}
          initialSearch={search}
          onOpenPatients={() => navigate(portalPath('patients'))}
          onOpenFarmVisits={() => navigate(portalPath('farms'))}
        />
      );
    case 'customers':
      return <CustomersModule key={search} initialSearch={search} isOnline={isOnline} canManage={hasPermission('customers.manage')} />;
    case 'customer_approvals':
      return (
        <CustomerApprovalsManager
          isOnline={isOnline}
          onPendingCountChange={onPendingApprovalsChange}
        />
      );
    case 'patients':
      return (
        <PatientsClinicManager
          isOnline={isOnline}
          canManage={hasPermission('patients.manage')}
          initialAnimalId={animalId}
          onInitialAnimalConsumed={() => navigate(portalPath('patients'), { replace: true })}
          onOpenConsultations={(animalId) => navigate(portalPath('consultations', { animal: animalId }))}
        />
      );
    case 'consultations':
      return (
        <ConsultationsManager
          isOnline={isOnline}
          canManage={hasPermission('consultations.manage')}
          initialAnimalId={animalId}
        />
      );
    case 'prescriptions':
      return (
        <PrescriptionsManager
          isOnline={isOnline}
          canManage={hasPermission(['prescriptions.manage', 'pharmacy.manage'])}
        />
      );
    case 'vaccinations':
      return (
        <VaccinationsDewormingManager
          isOnline={isOnline}
          canManage={hasPermission('vaccinations.manage')}
        />
      );
    case 'laboratory':
      return <ClinicLaboratoryManager canManage={hasPermission('laboratory.manage')} />;
    case 'surgery':
      return (
        <SurgeryHospitalisationManager
          isOnline={isOnline}
          canManage={hasPermission(['consultations.manage', 'patients.manage'])}
        />
      );
    case 'pharmacy':
      return (
        <PharmacyCatalogBatches
          key="pharmacy"
          initialTab="dispensing"
          title="Pharmacy"
          canManageCatalog={hasPermission(['pharmacy.manage', 'shop.manage'])}
          canManageBatches={hasPermission(['pharmacy.manage', 'inventory.manage'])}
          canDispense={hasPermission(['prescriptions.manage', 'pharmacy.manage'])}
        />
      );
    case 'shop':
      return (
        <PharmacyCatalogBatches
          key="shop"
          initialTab="catalogue"
          title="Shop products"
          canManageCatalog={hasPermission(['shop.manage', 'pharmacy.manage'])}
          canManageBatches={hasPermission(['pharmacy.manage', 'inventory.manage'])}
          canDispense={hasPermission(['prescriptions.manage', 'pharmacy.manage'])}
        />
      );
    case 'pos':
      return (
        <PosTerminal
          isOnline={isOnline}
          canTransact={hasPermission('pos.transact')}
          canManageReconciliation={hasPermission(['inventory.manage', 'finance.manage'])}
        />
      );
    case 'inventory':
      return <InventoryLedgerManager key={search} initialSearch={search} isOnline={isOnline} canManage={hasPermission(['inventory.manage', 'pharmacy.manage'])} />;
    case 'suppliers':
      return (
        <SuppliersPurchasesManager
          key="suppliers"
          initialTab="suppliers"
          isOnline={isOnline}
          canManageSuppliers={hasPermission('suppliers.manage')}
          canManagePurchases={hasPermission('purchases.manage')}
          canManageFinance={hasPermission('finance.manage')}
        />
      );
    case 'purchases':
      return (
        <SuppliersPurchasesManager
          key="purchases"
          initialTab="purchases"
          isOnline={isOnline}
          canManageSuppliers={hasPermission('suppliers.manage')}
          canManagePurchases={hasPermission('purchases.manage')}
          canManageFinance={hasPermission('finance.manage')}
        />
      );
    case 'farms':
      return (
        <FarmVisitsManager
          isOnline={isOnline}
          canManage={hasPermission(['farms.manage', 'customers.manage', 'consultations.manage'])}
        />
      );
    case 'finance':
      return (
        <FinanceHub
          isOnline={isOnline}
          canManage={hasPermission('finance.manage')}
          canTransact={hasPermission('pos.transact')}
        />
      );
    case 'expenses':
      return (
        <FinanceExpensesManager
          isOnline={isOnline}
          canManage={hasPermission(['expenses.manage', 'finance.manage'])}
        />
      );
    case 'employees':
      return (
        <EmployeesRbacManager
          canManageEmployees={hasPermission('employees.manage')}
          canManageRoles={hasPermission('roles.manage')}
        />
      );
    case 'reports':
      return <ReportsHome tab={params.get('tab')} />;
    case 'followups':
      return (
        <FollowUpsRemindersPanel
          isOnline={isOnline}
          canManage={hasPermission([
            'patients.manage',
            'consultations.manage',
            'vaccinations.manage',
            'appointments.manage',
          ])}
          onOpenAnimal={openAnimal}
        />
      );
    case 'feedback':
      return (
        <FeedbackManager
          canRespond={hasPermission(['customers.manage', 'cms.manage', 'dashboard.view'])}
          canPublishTestimonial={hasPermission('cms.manage')}
        />
      );
    case 'cms':
      return <CmsManager canManage={hasPermission('cms.manage')} />;
    case 'settings':
      return <SettingsModule />;
    case 'sync':
      return <OfflineSyncCenter />;
    case 'notifications':
      return (
        <NotificationCenter
          mode="staff"
          onNavigate={(mod) => navigate(portalPath(mod))}
          onUnreadCountChange={onUnreadCountChange}
        />
      );
    default:
      return null;
  }
}
