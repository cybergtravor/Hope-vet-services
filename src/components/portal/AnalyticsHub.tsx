/**
 * @fileoverview Veterinary Management Analytics panel (`AnalyticsHub`).
 * Aggregates financial cash flow, clinical caseload by species, appointment outcomes,
 * preventive vaccination/deworming compliance, follow-up completion, herd births/mortalities,
 * customer satisfaction scores, and pharmacy batch expiry risk.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Printer,
  RefreshCw,
  Star,
  Tractor,
  TrendingUp,
} from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { formatUgx } from '@/src/lib/utils.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Select } from '@/src/components/ui/fields.tsx';

interface AnalyticsPayload {
  windowDays: number;
  startDate: string;
  endDate: string;
  kpis: {
    totalInvoicedUgx: number;
    totalCollectedUgx: number;
    totalExpensesUgx: number;
    netCashFlowUgx: number;
    outstandingUgx: number;
    totalPatients: number;
    consultationsCount: number;
    appointmentsCount: number;
    farmVisitsCount: number;
    herdBirths: number;
    herdMortalities: number;
    expiredCostUgx: number;
    expiringSoonCostUgx: number;
    feedbackCount: number;
    avgOverallRating: number;
    recommendPct: number;
  };
  financialTrend: Array<{ month: string; revenue: number; collected: number; expenses: number }>;
  speciesBreakdown: Array<{ species: string; count: number }>;
  appointmentOutcomes: Array<{ status: string; count: number }>;
  preventiveHealth: {
    vaccinationsRecorded: number;
    vaccinationsOverdue: number;
    vaccinationsDue30d: number;
    dewormingsRecorded: number;
    dewormingsOverdue: number;
    dewormingsDue30d: number;
  };
  followUpStats: {
    scheduled: number;
    overdue: number;
    completed: number;
    missed: number;
  };
}

const CHART_COLORS = ['#1B4332', '#2D6A4F', '#52B788', '#B68A2D', '#40916C', '#74C69D', '#6C757D', '#95D5B2'];

export function AnalyticsHub() {
  const [days, setDays] = useState('90');
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/analytics/overview?days=${encodeURIComponent(days)}`);
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Unable to load veterinary management analytics.');
      }
      setData((await res.json()) as AnalyticsPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h2 className="font-display text-lg font-bold text-ink-900 inline-flex items-center gap-2">
            <Activity className="h-4 w-4 text-forest-800" aria-hidden="true" />
            Veterinary Management Analytics
          </h2>
          <p className="mt-0.5 text-xs text-ink-600">
            Cross-module clinical, herd, preventive health, pharmacy risk, satisfaction, and financial performance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={days} onChange={(e) => setDays(e.target.value)} className="h-9 w-36 text-xs" aria-label="Analytics timeframe">
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="180">Last 6 months</option>
            <option value="365">Last 12 months</option>
          </Select>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
          <Button type="button" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Print Brief
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
          Calculating clinic-wide analytics…
        </div>
      ) : data && k ? (
        <>
          <div className="hidden print:block border-b border-sage-300 pb-3">
            <h1 className="font-display text-xl font-bold text-forest-900">Hope Veterinary Services — Management Brief</h1>
            <p className="text-xs text-ink-600">
              Period: {data.startDate} to {data.endDate} ({data.windowDays} days)
            </p>
          </div>

          {/* Primary KPI Row */}
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500 flex items-center gap-1">
                <TrendingUp className="h-3.5 w-3.5 text-forest-700" aria-hidden="true" />
                Cash Collected
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-forest-900 tabular-nums">
                {formatUgx(k.totalCollectedUgx)}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-500 tabular-nums">
                Invoiced: {formatUgx(k.totalInvoicedUgx)}
              </p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500">Net Cash Flow</p>
              <p className={`mt-1 font-mono text-lg font-bold tabular-nums ${k.netCashFlowUgx >= 0 ? 'text-forest-900' : 'text-red-700'}`}>
                {formatUgx(k.netCashFlowUgx)}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-500 tabular-nums">
                Expenses: {formatUgx(k.totalExpensesUgx)}
              </p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500">Clinical Activity</p>
              <p className="mt-1 font-mono text-lg font-bold text-ink-900 tabular-nums">
                {k.consultationsCount} consults
              </p>
              <p className="mt-0.5 text-[11px] text-ink-500 tabular-nums">
                {k.appointmentsCount} appts · {k.totalPatients} patients
              </p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500 flex items-center gap-1">
                <Star className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />
                Client Satisfaction
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-ink-900 tabular-nums">
                {k.feedbackCount > 0 ? `${k.avgOverallRating.toFixed(1)} / 5.0` : 'No reviews'}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-500 tabular-nums">
                {k.feedbackCount > 0 ? `${k.recommendPct}% recommend (${k.feedbackCount})` : 'Awaiting evaluations'}
              </p>
            </div>
          </div>

          {/* Secondary Operational Strip */}
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-sage-200 bg-sage-50/50 p-4">
              <p className="text-[11px] font-medium text-ink-600 flex items-center gap-1">
                <Tractor className="h-3.5 w-3.5 text-forest-800" aria-hidden="true" />
                Farm & Herd Activity
              </p>
              <p className="mt-1 font-mono text-sm font-bold text-ink-900 tabular-nums">
                {k.farmVisitsCount} visits
              </p>
              <p className="text-[11px] text-ink-500 tabular-nums">
                +{k.herdBirths} births · −{k.herdMortalities} mortalities
              </p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-sage-50/50 p-4">
              <p className="text-[11px] font-medium text-ink-600">Vaccination Status</p>
              <p className="mt-1 font-mono text-sm font-bold text-ink-900 tabular-nums">
                {data.preventiveHealth.vaccinationsOverdue} overdue
              </p>
              <p className="text-[11px] text-ink-500 tabular-nums">
                {data.preventiveHealth.vaccinationsDue30d} due in 30d · {data.preventiveHealth.vaccinationsRecorded} total
              </p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-sage-50/50 p-4">
              <p className="text-[11px] font-medium text-ink-600">Follow-up Queue</p>
              <p className="mt-1 font-mono text-sm font-bold text-ink-900 tabular-nums">
                {data.followUpStats.overdue} overdue
              </p>
              <p className="text-[11px] text-ink-500 tabular-nums">
                {data.followUpStats.scheduled} scheduled · {data.followUpStats.completed} done
              </p>
            </div>
            <div className={`rounded-lg border p-4 ${k.expiredCostUgx > 0 ? 'border-red-200 bg-red-50/70' : 'border-gold-200 bg-gold-50/50'}`}>
              <p className="text-[11px] font-medium text-ink-700 flex items-center gap-1">
                <AlertTriangle className={`h-3.5 w-3.5 ${k.expiredCostUgx > 0 ? 'text-red-700' : 'text-gold-700'}`} aria-hidden="true" />
                Expiry Value at Risk
              </p>
              <p className={`mt-1 font-mono text-sm font-bold tabular-nums ${k.expiredCostUgx > 0 ? 'text-red-800' : 'text-ink-900'}`}>
                {formatUgx(k.expiredCostUgx + k.expiringSoonCostUgx)}
              </p>
              <p className="text-[11px] text-ink-600 tabular-nums">
                Expired: {formatUgx(k.expiredCostUgx)}
              </p>
            </div>
          </div>

          {/* Charts Grid */}
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-ink-900">Revenue, Collections &amp; Expenses</h3>
              {data.financialTrend.length === 0 ? (
                <p className="py-12 text-center text-xs text-ink-500">No financial entries recorded in this timeframe yet.</p>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.financialTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5EAE6" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(val) => formatUgx(Number(val ?? 0))} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="revenue" name="Invoiced" fill="#1B4332" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="collected" name="Collected" fill="#52B788" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="expenses" name="Expenses" fill="#B68A2D" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <section className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-ink-900">Patient Caseload by Species</h3>
              {data.speciesBreakdown.length === 0 ? (
                <p className="py-12 text-center text-xs text-ink-500">No registered animals yet.</p>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.speciesBreakdown}
                        dataKey="count"
                        nameKey="species"
                        cx="50%"
                        cy="50%"
                        outerRadius={82}
                        label={({ name, percent }) => `${String(name ?? '')} ${Math.round(Number(percent ?? 0) * 100)}%`}
                      >
                        {data.speciesBreakdown.map((entry, idx) => (
                          <Cell key={entry.species} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>
          </div>

          {/* Appointment Outcomes & Preventive Table */}
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-ink-900">Appointment Outcomes</h3>
              {data.appointmentOutcomes.length === 0 ? (
                <p className="py-6 text-center text-xs text-ink-500">No appointments in this period.</p>
              ) : (
                <ul className="divide-y divide-sage-100 text-xs">
                  {data.appointmentOutcomes.map((ao) => (
                    <li key={ao.status} className="flex items-center justify-between py-2">
                      <span className="capitalize font-medium text-ink-700">{ao.status.replace(/_/g, ' ')}</span>
                      <span className="font-mono font-semibold text-forest-900 tabular-nums">{ao.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-ink-900">Preventive Care &amp; Receivables Summary</h3>
              <dl className="divide-y divide-sage-100 text-xs">
                <div className="flex justify-between py-2">
                  <dt className="text-ink-600">Deworming Overdue / Due in 30d</dt>
                  <dd className="font-mono font-semibold tabular-nums text-ink-900">
                    {data.preventiveHealth.dewormingsOverdue} / {data.preventiveHealth.dewormingsDue30d}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-ink-600">Vaccination Overdue / Due in 30d</dt>
                  <dd className="font-mono font-semibold tabular-nums text-ink-900">
                    {data.preventiveHealth.vaccinationsOverdue} / {data.preventiveHealth.vaccinationsDue30d}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-ink-600">Outstanding Receivables</dt>
                  <dd className="font-mono font-semibold tabular-nums text-gold-800">{formatUgx(k.outstandingUgx)}</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-ink-600">Missed Follow-ups</dt>
                  <dd className="font-mono font-semibold tabular-nums text-ink-900">{data.followUpStats.missed}</dd>
                </div>
              </dl>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
