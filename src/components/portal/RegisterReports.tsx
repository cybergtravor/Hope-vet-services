/** @fileoverview Date-range lists of clinic work: clients, animals, appointments and treatments. */
import { useEffect, useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { downloadCsv } from '@/src/lib/export-csv.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select } from '@/src/components/ui/fields.tsx';

const TYPES = [
  ['registrations', 'New clients'],
  ['animals', 'Animals registered'],
  ['appointments', 'Appointments'],
  ['consultations', 'Consultations'],
  ['vaccinations', 'Vaccinations'],
  ['dewormings', 'Deworming'],
] as const;

interface Report {
  label: string;
  category: string;
  columns: string[];
  rows: Array<Record<string, string | number | null>>;
  truncated: boolean;
  from: string;
  to: string;
}

export function RegisterReports() {
  const today = clinicToday();
  const [type, setType] = useState<string>('registrations');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [category, setCategory] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setReport(null);
    setError(null);
    setCategory('');
    authFetch(`/api/reports/register/${type}?from=${from}&to=${to}`)
      .then(async (res) => {
        const body = (await res.json()) as { report?: Report; error?: string };
        if (!res.ok || !body.report) throw new Error(body.error ?? 'The report could not be loaded.');
        if (current) setReport(body.report);
      })
      .catch((err: unknown) => {
        if (!current) return;
        setError(err instanceof TypeError ? 'Reports need an internet connection.' : err instanceof Error ? err.message : 'The report could not be loaded.');
      });
    return () => {
      current = false;
    };
  }, [type, from, to]);

  const categories = useMemo(
    () => [...new Set(report?.rows.map((row) => String(row[report.category] ?? '')).filter(Boolean))].sort(),
    [report],
  );
  const rows = report?.rows.filter((row) => !category || String(row[report.category] ?? '') === category) ?? [];

  return (
    <div className="space-y-5">
      <div className="hidden border-b border-sage-300 pb-3 print:block">
        <p className="font-display text-lg font-bold">{BUSINESS.name}: {report?.label}</p>
        <p className="text-sm">{from} to {to}{category && `, ${category}`}</p>
      </div>

      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div className="space-y-1">
          <Label htmlFor="rr-type">Report</Label>
          <Select id="rr-type" value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map(([id, label]) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="rr-from">From</Label>
          <Input id="rr-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rr-to">To</Label>
          <Input id="rr-to" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </div>
        {categories.length > 1 && (
          <div className="space-y-1">
            <Label htmlFor="rr-category">{report?.category}</Label>
            <Select id="rr-category" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All</option>
              {categories.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </Select>
          </div>
        )}
        <div className="flex gap-2 sm:ml-auto">
          <Button
            variant="outline"
            disabled={rows.length === 0}
            onClick={() => report && downloadCsv(`${type}-${from}-to-${to}`, [report.columns, ...rows.map((row) => report.columns.map((c) => row[c]))])}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export
          </Button>
          <Button variant="outline" disabled={rows.length === 0} onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print
          </Button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {!report && !error && <p role="status" className="text-sm text-ink-600">Loading…</p>}
      {report && (
        <>
          <p className="text-sm text-ink-700">
            <strong className="tabular-nums">{rows.length}</strong> {rows.length === 1 ? 'record' : 'records'}
            {report.truncated && '. Only the newest are shown: choose a shorter period to see the rest.'}
          </p>
          {rows.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-sage-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-sage-200 bg-sage-50 text-ink-700">
                  <tr>
                    {report.columns.map((column) => (
                      <th key={column} scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">{column}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {rows.map((row, i) => (
                    <tr key={i}>
                      {report.columns.map((column) => (
                        <td key={column} className={`px-4 py-2.5 align-top text-ink-800 ${/^[+\d-]+$|^HVS-/.test(String(row[column])) ? 'tabular-nums' : 'max-w-64'}`}>{row[column] ?? ''}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
