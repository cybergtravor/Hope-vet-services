/**
 * @fileoverview Clinical workflow management components:
 * - `ConsultationsManager`: Vitals, history, diagnosis, draft/sign workflow, optimistic locking.
 * - `PrescriptionsManager`: Non-destructive prescribing, amendments (`parent_prescription_id`), and dispensing.
 * - `VaccinationsDewormingManager`: Immunisation & parasite control logs with due-date reminders.
 * - `ClinicLaboratoryManager`: Lab order tracking, results, attachments, and verification.
 * - `SurgeryHospitalisationManager`: Surgical procedures and inpatient ward admissions/discharges.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FilePenLine, Lock, Plus, Printer, Receipt, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import type {
  AnimalPatientRow,
  ConsultationRow,
  DewormingRow,
  HospitalisationRow,
  LabOrderRow,
  PrescriptionRow,
  SurgeryRow,
  VaccinationRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { ClinicalDocumentModal } from './ClinicalDocuments.tsx';

interface ProductOption {
  id: number;
  name: string;
  category: string;
  unit: string;
  stockQty: number;
  requiresPrescription: boolean;
  batchNumber: string | null;
  expiryDate: string | null;
}

const today = () => clinicToday();

// ============================================================
// 1. CONSULTATIONS MANAGER
// ============================================================
export function ConsultationsManager({
  isOnline,
  canManage,
  initialAnimalId,
}: {
  isOnline: boolean;
  canManage: boolean;
  initialAnimalId?: number | null;
}) {
  const [rows, setRows] = useState<ConsultationRow[]>([]);
  const [patients, setPatients] = useState<AnimalPatientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(Boolean(initialAnimalId));
  const [editing, setEditing] = useState<ConsultationRow | null>(null);
  const [printing, setPrinting] = useState<ConsultationRow | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Form state
  const [animalId, setAnimalId] = useState(initialAnimalId ? String(initialAnimalId) : '');
  const [attendingVetName, setAttendingVetName] = useState('');
  const [visitDate, setVisitDate] = useState(today());
  const [presentingComplaint, setPresentingComplaint] = useState('');
  const [symptoms, setSymptoms] = useState('');
  const [medicalHistory, setMedicalHistory] = useState('');
  const [clinicalFindings, setClinicalFindings] = useState('');
  const [temperatureC, setTemperatureC] = useState('');
  const [pulseBpm, setPulseBpm] = useState('');
  const [respiratoryRateRpm, setRespiratoryRateRpm] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [otherObservations, setOtherObservations] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [treatmentPlan, setTreatmentPlan] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpRecommendations, setFollowUpRecommendations] = useState('');
  const [doctorNotes, setDoctorNotes] = useState('');
  const [consultationFeeUgx, setConsultationFeeUgx] = useState('0');
  const [amendmentReason, setAmendmentReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [invoicingId, setInvoicingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, pRes] = await Promise.all([
        authFetch('/api/clinic/consultations'),
        authFetch('/api/clinic/patients'),
      ]);
      if (cRes.ok) {
        const d = (await cRes.json()) as { consultations: ConsultationRow[] };
        setRows(d.consultations ?? []);
      }
      if (pRes.ok) {
        const p = (await pRes.json()) as { patients: AnimalPatientRow[] };
        setPatients(p.patients ?? []);
      }
    } catch {
      setError('Unable to load consultations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startEdit = (row: ConsultationRow) => {
    setEditing(row);
    setAnimalId(String(row.animalId));
    setAttendingVetName(row.attendingVetName || row.signedByName || '');
    setVisitDate(row.visitDate);
    setPresentingComplaint(row.presentingComplaint);
    setSymptoms(row.symptoms || '');
    setMedicalHistory(row.medicalHistory || '');
    setClinicalFindings(row.clinicalFindings || '');
    setTemperatureC(row.temperatureC || '');
    setPulseBpm(row.pulseBpm || '');
    setRespiratoryRateRpm(row.respiratoryRateRpm || '');
    setWeightKg(row.weightKg || '');
    setOtherObservations(row.otherObservations || '');
    setDiagnosis(row.diagnosis || '');
    setTreatmentPlan(row.treatmentPlan || '');
    setFollowUpDate(row.followUpDate || '');
    setFollowUpRecommendations(row.followUpRecommendations || '');
    setDoctorNotes(row.doctorNotes || '');
    setConsultationFeeUgx(row.consultationFeeUgx || '0');
    setAmendmentReason('');
    setShowForm(true);
  };

  const resetForm = () => {
    setEditing(null);
    setAttendingVetName('');
    setPresentingComplaint('');
    setSymptoms('');
    setMedicalHistory('');
    setClinicalFindings('');
    setTemperatureC('');
    setPulseBpm('');
    setRespiratoryRateRpm('');
    setWeightKg('');
    setOtherObservations('');
    setDiagnosis('');
    setTreatmentPlan('');
    setFollowUpDate('');
    setFollowUpRecommendations('');
    setDoctorNotes('');
    setConsultationFeeUgx('0');
    setAmendmentReason('');
  };

  const saveConsultation = async (action: 'save' | 'sign' | 'complete' | 'addendum') => {
    if (!animalId || !presentingComplaint.trim()) {
      setError('Select a patient and enter the presenting complaint.');
      return;
    }
    if (editing && editing.status !== 'draft' && action !== 'complete' && amendmentReason.trim().length < 4) {
      setError('Signed or completed consultations cannot be silently overwritten. Provide an addendum reason (minimum 4 characters).');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);

    const payload = {
      animalId: Number(animalId),
      attendingVetName: attendingVetName.trim() || null,
      visitDate,
      presentingComplaint: presentingComplaint.trim(),
      symptoms: symptoms.trim() || null,
      medicalHistory: medicalHistory.trim() || null,
      clinicalFindings: clinicalFindings.trim() || null,
      temperatureC: temperatureC.trim() || null,
      pulseBpm: pulseBpm.trim() || null,
      respiratoryRateRpm: respiratoryRateRpm.trim() || null,
      weightKg: weightKg ? Number(weightKg) : null,
      otherObservations: otherObservations.trim() || null,
      diagnosis: diagnosis.trim() || null,
      treatmentPlan: treatmentPlan.trim() || null,
      followUpDate: followUpDate || null,
      followUpRecommendations: followUpRecommendations.trim() || null,
      doctorNotes: doctorNotes.trim() || null,
      consultationFeeUgx: Number(consultationFeeUgx) || 0,
    };

    try {
      if (!isOnline && !editing) {
        await queueOfflineMutation('consultations', 'create', payload);
        setNotice('Consultation draft saved offline. It will sync safely when reconnected.');
        resetForm();
        setShowForm(false);
        return;
      }

      if (editing) {
        const res = await authFetch(`/api/clinic/consultations/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...payload,
            baseVersion: editing.version,
            action: editing.status !== 'draft' && action === 'save' ? 'addendum' : action,
            amendmentReason: amendmentReason.trim() || undefined,
          }),
        });
        if (res.status === 409) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          setError(d.error || 'Version conflict: another user modified this consultation.');
          await load();
          return;
        }
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(d.error || 'Unable to update consultation.');
        }
        setNotice(
          action === 'addendum' || (editing.status !== 'draft' && action === 'save')
            ? 'Audited addendum saved to consultation.'
            : `Consultation ${action === 'save' ? 'updated' : action === 'sign' ? 'signed' : 'completed'}.`,
        );
      } else {
        const status = action === 'complete' ? 'completed' : action === 'sign' ? 'signed' : 'draft';
        const res = await authFetch('/api/clinic/consultations', {
          method: 'POST',
          body: JSON.stringify({ ...payload, status }),
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(d.error || 'Unable to save consultation.');
        }
        setNotice(`Consultation saved as ${status} (recorded in clinical audit log).`);
      }

      resetForm();
      setShowForm(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save consultation.');
    } finally {
      setSaving(false);
    }
  };

  const createInvoiceFromConsultation = async (row: ConsultationRow) => {
    setError(null);
    setNotice(null);
    setInvoicingId(row.id);
    try {
      const res = await authFetch(`/api/finance/invoices/from-consultation/${row.id}`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        error?: string;
        duplicate?: boolean;
        invoice?: { invoiceNumber: string; totalUgx: string };
      };
      if (!res.ok) {
        if (res.status === 409 && data.invoice?.invoiceNumber) {
          setNotice(`Invoice ${data.invoice.invoiceNumber} already exists for this consultation.`);
          await load();
          return;
        }
        throw new Error(data.error || 'Unable to create invoice from consultation.');
      }
      setNotice(
        data.duplicate
          ? `Linked invoice ${data.invoice?.invoiceNumber ?? ''} already exists.`
          : `Created invoice ${data.invoice?.invoiceNumber ?? ''} (UGX ${Number(data.invoice?.totalUgx ?? 0).toLocaleString()}) including consultation fee and prescriptions.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate invoice.');
    } finally {
      setInvoicingId(null);
    }
  };

  const selectedPatient = animalId ? patients.find((p) => String(p.id) === animalId) : null;
  const printingAnimal = printing ? patients.find((p) => p.id === printing.animalId) : null;
  const filteredRows = rows.filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      (r.animalName || '').toLowerCase().includes(q) ||
      (r.animalCode || '').toLowerCase().includes(q) ||
      r.presentingComplaint.toLowerCase().includes(q) ||
      (r.diagnosis || '').toLowerCase().includes(q) ||
      (r.attendingVetName || '').toLowerCase().includes(q) ||
      (r.signedByName || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Consultations
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Record clinical examinations, vitals, diagnoses, treatment plans, and signed vet notes.
          </p>
        </div>
        {canManage && (
          <Button type="button" onClick={() => { resetForm(); setShowForm((v) => !v); }}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {showForm ? 'Close Form' : 'New Consultation'}
          </Button>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900" role="status">
          {notice}
        </div>
      )}

      {showForm && canManage && (
        <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-ink-900">
              {editing ? `Edit Consultation #${editing.id} (v${editing.version})` : 'New Veterinary Consultation'}
            </h2>
            {editing && editing.status !== 'draft' && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900">
                <Lock className="h-3 w-3" aria-hidden="true" />
                {editing.status} record — changes require an audited addendum reason
              </span>
            )}
          </div>

          {selectedPatient && (selectedPatient.allergies || selectedPatient.medicalWarnings) && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                {selectedPatient.allergies && <p><strong>Allergies:</strong> {selectedPatient.allergies}</p>}
                {selectedPatient.medicalWarnings && <p><strong>Warnings:</strong> {selectedPatient.medicalWarnings}</p>}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="lg:col-span-2 space-y-1">
              <Label htmlFor="con-patient">Animal Patient *</Label>
              <Select id="con-patient" value={animalId} onChange={(e) => setAnimalId(e.target.value)} disabled={Boolean(editing)}>
                <option value="">Select patient…</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.tagOrName} ({p.animalCode || `#${p.id}`}) — {p.species}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="con-date">Visit Date *</Label>
              <Input id="con-date" type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="con-fee">Consultation Fee (UGX)</Label>
              <Input id="con-fee" type="number" min="0" value={consultationFeeUgx} onChange={(e) => setConsultationFeeUgx(e.target.value)} />
            </div>

            <div className="sm:col-span-2 lg:col-span-2 space-y-1">
              <Label htmlFor="con-vet">Veterinarian Responsible</Label>
              <Input
                id="con-vet"
                value={attendingVetName}
                onChange={(e) => setAttendingVetName(e.target.value)}
                placeholder="Defaults to signed-in clinician"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-2 space-y-1">
              <Label htmlFor="con-complaint">Presenting Complaint *</Label>
              <Input id="con-complaint" value={presentingComplaint} onChange={(e) => setPresentingComplaint(e.target.value)} placeholder="Owner's main concern & duration of signs" />
            </div>
            <div className="sm:col-span-2 lg:col-span-4 space-y-1">
              <Label htmlFor="con-symptoms">Observed Symptoms</Label>
              <Textarea id="con-symptoms" rows={2} value={symptoms} onChange={(e) => setSymptoms(e.target.value)} placeholder="Fever, anorexia, lethargy, coughing, diarrhoea, limping, discharge…" />
            </div>
            <div className="sm:col-span-2 lg:col-span-4 space-y-1">
              <Label htmlFor="con-history">Relevant Medical History</Label>
              <Textarea id="con-history" rows={2} value={medicalHistory} onChange={(e) => setMedicalHistory(e.target.value)} placeholder="Previous illnesses, vaccinations, recent diet or exposure" />
            </div>

            {/* Vitals */}
            <div className="space-y-1">
              <Label htmlFor="con-temp">Temperature (°C)</Label>
              <Input id="con-temp" value={temperatureC} onChange={(e) => setTemperatureC(e.target.value)} placeholder="e.g. 38.6" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="con-pulse">Pulse (bpm)</Label>
              <Input id="con-pulse" value={pulseBpm} onChange={(e) => setPulseBpm(e.target.value)} placeholder="e.g. 88" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="con-resp">Respiratory Rate (rpm)</Label>
              <Input id="con-resp" value={respiratoryRateRpm} onChange={(e) => setRespiratoryRateRpm(e.target.value)} placeholder="e.g. 24" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="con-weight">Weight (kg)</Label>
              <Input id="con-weight" type="number" step="0.01" min="0" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} placeholder="e.g. 18.5" />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <Label htmlFor="con-findings">Clinical Examination Findings</Label>
              <Textarea id="con-findings" rows={2} value={clinicalFindings} onChange={(e) => setClinicalFindings(e.target.value)} />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <Label htmlFor="con-obs">Clinical Observations</Label>
              <Textarea id="con-obs" rows={2} value={otherObservations} onChange={(e) => setOtherObservations(e.target.value)} />
            </div>

            <div className="sm:col-span-2 space-y-1">
              <Label htmlFor="con-dx">Diagnosis</Label>
              <Textarea id="con-dx" rows={2} value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <Label htmlFor="con-tx">Treatment Plan</Label>
              <Textarea id="con-tx" rows={2} value={treatmentPlan} onChange={(e) => setTreatmentPlan(e.target.value)} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="con-fu-date">Follow-up Date</Label>
              <Input id="con-fu-date" type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} />
            </div>
            <div className="sm:col-span-3 space-y-1">
              <Label htmlFor="con-fu-rec">Follow-up Recommendations</Label>
              <Input id="con-fu-rec" value={followUpRecommendations} onChange={(e) => setFollowUpRecommendations(e.target.value)} />
            </div>

            <div className="sm:col-span-2 lg:col-span-4 space-y-1">
              <Label htmlFor="con-notes">Veterinary Doctor Notes</Label>
              <Textarea id="con-notes" rows={2} value={doctorNotes} onChange={(e) => setDoctorNotes(e.target.value)} />
            </div>

            {editing && editing.status !== 'draft' && (
              <div className="sm:col-span-2 lg:col-span-4 space-y-1">
                <Label htmlFor="con-reason">Addendum Reason * (required for signed/completed records)</Label>
                <Input
                  id="con-reason"
                  value={amendmentReason}
                  onChange={(e) => setAmendmentReason(e.target.value)}
                  placeholder="Explain why this addendum is being added to the locked record"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            {editing && editing.status !== 'draft' ? (
              <Button type="button" disabled={saving} onClick={() => void saveConsultation('addendum')}>
                Record Audited Addendum
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={saving} onClick={() => void saveConsultation('save')}>
                  {isOnline ? 'Save Draft' : 'Save Draft Offline'}
                </Button>
                <Button type="button" variant="secondary" disabled={saving || !isOnline} onClick={() => void saveConsultation('sign')}>
                  Sign Consultation
                </Button>
                <Button type="button" disabled={saving || !isOnline} onClick={() => void saveConsultation('complete')}>
                  Complete &amp; Lock
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Search & Status Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-400" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search patient, complaint, diagnosis, vet…"
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="signed">Signed</option>
          <option value="completed">Completed</option>
        </Select>
      </div>

      <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-5 py-3">Date</th>
              <th className="px-5 py-3">Patient</th>
              <th className="px-5 py-3">Complaint / Symptoms / Diagnosis</th>
              <th className="px-5 py-3">Status &amp; Vet</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {loading ? (
              <tr><td colSpan={5} className="px-5 py-10 text-center text-ink-500">Loading consultations…</td></tr>
            ) : filteredRows.length === 0 ? (
              <tr><td colSpan={5} className="px-5 py-10 text-center text-ink-500">No consultations match your criteria.</td></tr>
            ) : (
              filteredRows.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3 font-mono tabular-nums">{r.visitDate}</td>
                  <td className="px-5 py-3 font-medium text-ink-900">
                    {r.animalName || `#${r.animalId}`}
                    <p className="font-mono text-[11px] text-ink-500">{r.animalCode || ''}</p>
                  </td>
                  <td className="px-5 py-3">
                    <p className="text-ink-900 font-medium">{r.presentingComplaint}</p>
                    {r.symptoms && <p className="text-[11px] text-ink-600">Symptoms: {r.symptoms}</p>}
                    {r.diagnosis && <p className="text-[11px] text-forest-800">Dx: {r.diagnosis}</p>}
                  </td>
                  <td className="px-5 py-3 capitalize">
                    <span className="inline-flex items-center gap-1 font-medium text-forest-900">
                      {r.status !== 'draft' && <Lock className="h-3 w-3 text-forest-700" aria-hidden="true" />}
                      {r.status}
                    </span>
                    {(r.signedByName || r.attendingVetName) && (
                      <p className="text-[11px] text-ink-500">Vet: {r.signedByName || r.attendingVetName}</p>
                    )}
                    {r.invoiceNumber && (
                      <p className="mt-0.5 font-mono text-[10px] text-forest-800">
                        {r.invoiceNumber} · <span className="capitalize font-sans">{r.invoiceStatus || 'unpaid'}</span>
                      </p>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap space-x-2">
                    {canManage && isOnline && !r.invoiceId && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={invoicingId === r.id}
                        onClick={() => void createInvoiceFromConsultation(r)}
                      >
                        <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                        {invoicingId === r.id ? 'Creating…' : 'Create Invoice'}
                      </Button>
                    )}
                    {canManage && r.status !== 'completed' && (
                      <Button type="button" variant="outline" size="sm" onClick={() => startEdit(r)}>
                        {r.status === 'draft' ? 'Edit' : 'Addendum'}
                      </Button>
                    )}
                    <Button type="button" variant="ghost" size="sm" onClick={() => setPrinting(r)}>
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {printing && printingAnimal && (
        <ClinicalDocumentModal
          docType="consultation_report"
          animal={printingAnimal}
          consultation={printing}
          onClose={() => setPrinting(null)}
        />
      )}
    </div>
  );
}

// ============================================================
// 2. PRESCRIPTIONS MANAGER (Non-Destructive Amendments & Stock Dispensing)
// ============================================================
export function PrescriptionsManager({
  isOnline,
  canManage,
}: {
  isOnline: boolean;
  canManage: boolean;
}) {
  const [rows, setRows] = useState<PrescriptionRow[]>([]);
  const [consultations, setConsultations] = useState<ConsultationRow[]>([]);
  const [patients, setPatients] = useState<AnimalPatientRow[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [amending, setAmending] = useState<PrescriptionRow | null>(null);
  const [printing, setPrinting] = useState<PrescriptionRow | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [consultationId, setConsultationId] = useState('');
  const [productId, setProductId] = useState('');
  const [prescriptionDate, setPrescriptionDate] = useState(today());
  const [requiresVetAuth, setRequiresVetAuth] = useState(false);
  const [medicationName, setMedicationName] = useState('');
  const [strength, setStrength] = useState('');
  const [dosage, setDosage] = useState('');
  const [route, setRoute] = useState('');
  const [frequency, setFrequency] = useState('');
  const [duration, setDuration] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [withdrawalPeriod, setWithdrawalPeriod] = useState('');
  const [instructions, setInstructions] = useState('');
  const [amendmentReason, setAmendmentReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [rxRes, cRes, pRes, oRes] = await Promise.all([
        authFetch('/api/clinic/prescriptions'),
        authFetch('/api/clinic/consultations'),
        authFetch('/api/clinic/patients'),
        authFetch('/api/clinic/options'),
      ]);
      if (rxRes.ok) {
        const d = (await rxRes.json()) as { prescriptions: PrescriptionRow[] };
        setRows(d.prescriptions ?? []);
      }
      if (cRes.ok) {
        const c = (await cRes.json()) as { consultations: ConsultationRow[] };
        setConsultations(c.consultations ?? []);
      }
      if (pRes.ok) {
        const p = (await pRes.json()) as { patients: AnimalPatientRow[] };
        setPatients(p.patients ?? []);
      }
      if (oRes.ok) {
        const o = (await oRes.json()) as { products: ProductOption[] };
        setProducts(o.products ?? []);
      }
    } catch {
      setError('Unable to load prescriptions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleProductPick = (pid: string) => {
    setProductId(pid);
    const prod = products.find((p) => String(p.id) === pid);
    if (prod) {
      setMedicationName(prod.name);
      setRequiresVetAuth(Boolean(prod.requiresPrescription));
    } else {
      setRequiresVetAuth(false);
    }
  };

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    const con = consultations.find((c) => String(c.id) === consultationId);
    if (!con) {
      setError('Select the consultation this prescription belongs to.');
      return;
    }
    setError(null);
    const payload = {
      consultationId: con.id,
      animalId: con.animalId,
      productId: productId ? Number(productId) : null,
      medicationName: medicationName.trim(),
      strength: strength.trim() || null,
      dosage: dosage.trim(),
      route: route.trim() || null,
      frequency: frequency.trim(),
      duration: duration.trim(),
      quantity: Math.max(1, Number(quantity) || 1),
      withdrawalPeriod: withdrawalPeriod.trim() || null,
      instructions: instructions.trim() || null,
      prescriptionDate: prescriptionDate || today(),
      requiresVetAuth,
    };

    if (!isOnline) {
      await queueOfflineMutation('prescriptions', 'create', payload);
      setNotice('Prescription saved offline; it will sync safely when reconnected.');
      setShowForm(false);
      return;
    }

    const res = await authFetch('/api/clinic/prescriptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Failed to issue prescription.');
      return;
    }
    setNotice('Prescription issued and recorded in clinical audit log.');
    setShowForm(false);
    setProductId('');
    setRequiresVetAuth(false);
    setMedicationName('');
    setStrength('');
    setDosage('');
    setRoute('');
    setFrequency('');
    setDuration('');
    setQuantity('1');
    setWithdrawalPeriod('');
    setInstructions('');
    await load();
  };

  const handleAuthorize = async (rx: PrescriptionRow) => {
    setError(null);
    const res = await authFetch(`/api/clinic/prescriptions/${rx.id}/authorize`, {
      method: 'POST',
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to authorise prescription.');
      return;
    }
    setNotice(`Veterinary authorisation recorded for Rx #${rx.id} (${rx.medicationName}).`);
    await load();
  };

  const openAmend = (rx: PrescriptionRow) => {
    setAmending(rx);
    setProductId(rx.productId ? String(rx.productId) : '');
    setMedicationName(rx.medicationName);
    setStrength(rx.strength || '');
    setDosage(rx.dosage);
    setRoute(rx.route || '');
    setFrequency(rx.frequency);
    setDuration(rx.duration);
    setQuantity(String(rx.quantity));
    setWithdrawalPeriod(rx.withdrawalPeriod || '');
    setInstructions(rx.instructions || '');
    setAmendmentReason('');
  };

  const submitAmend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amending) return;
    setError(null);
    const res = await authFetch(`/api/clinic/prescriptions/${amending.id}/amend`, {
      method: 'POST',
      body: JSON.stringify({
        amendmentReason: amendmentReason.trim(),
        productId: productId ? Number(productId) : null,
        medicationName: medicationName.trim(),
        strength: strength.trim() || null,
        dosage: dosage.trim(),
        route: route.trim() || null,
        frequency: frequency.trim(),
        duration: duration.trim(),
        quantity: Math.max(1, Number(quantity) || 1),
        withdrawalPeriod: withdrawalPeriod.trim() || null,
        instructions: instructions.trim() || null,
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to amend prescription.');
      return;
    }
    setNotice(`Non-destructive amendment recorded. Original Rx #${amending.id} preserved.`);
    setAmending(null);
    await load();
  };

  const handleDispense = async (rx: PrescriptionRow) => {
    setError(null);
    const res = await authFetch(`/api/clinic/prescriptions/${rx.id}/dispense`, {
      method: 'POST',
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to dispense prescription.');
      return;
    }
    setNotice(`Dispensed ${rx.medicationName}${rx.productId ? ' and updated pharmacy stock.' : '.'}`);
    await load();
  };

  const selectedConsult = consultations.find((c) => String(c.id) === consultationId);
  const selectedRxPatient = selectedConsult ? patients.find((p) => p.id === selectedConsult.animalId) : null;
  const selectedProduct = productId ? products.find((p) => String(p.id) === productId) : null;
  const printingAnimal = printing ? patients.find((p) => p.id === printing.animalId) : null;

  const filteredRows = rows.filter((rx) => {
    if (statusFilter !== 'all' && rx.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      rx.medicationName.toLowerCase().includes(q) ||
      (rx.animalName || '').toLowerCase().includes(q) ||
      (rx.ownerName || '').toLowerCase().includes(q) ||
      (rx.prescribedByName || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Prescriptions
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Structured prescribing with veterinary authorisation controls, non-destructive amendment chains, and dispensing audit.
          </p>
        </div>
        {canManage && (
          <Button type="button" onClick={() => setShowForm((v) => !v)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {showForm ? 'Close Form' : 'Issue Prescription'}
          </Button>
        )}
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">{error}</div>}
      {notice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900" role="status">{notice}</div>}

      {showForm && canManage && (
        <form onSubmit={(e) => void handleIssue(e)} className="rounded-lg border border-sage-200 bg-white p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-ink-900">Issue New Prescription</h2>

          {selectedRxPatient && (selectedRxPatient.allergies || selectedRxPatient.medicalWarnings) && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" aria-hidden="true" />
              <div>
                {selectedRxPatient.allergies && <p><strong>Patient Allergy Alert:</strong> {selectedRxPatient.allergies}</p>}
                {selectedRxPatient.medicalWarnings && <p><strong>Medical Warning:</strong> {selectedRxPatient.medicalWarnings}</p>}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="rx-con">Consultation *</Label>
              <Select id="rx-con" value={consultationId} onChange={(e) => setConsultationId(e.target.value)} required>
                <option value="">Select consultation…</option>
                {consultations.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.id} · {c.animalName || `Patient #${c.animalId}`} ({c.visitDate})
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-date">Prescription Date *</Label>
              <Input id="rx-date" type="date" value={prescriptionDate} onChange={(e) => setPrescriptionDate(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-prod">Link Pharmacy Product</Label>
              <Select id="rx-prod" value={productId} onChange={(e) => handleProductPick(e.target.value)}>
                <option value="">Manual entry / not stocked</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Stock: {p.stockQty}){p.requiresPrescription ? ' [Rx Required]' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-med">Medication Name *</Label>
              <Input id="rx-med" value={medicationName} onChange={(e) => setMedicationName(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-str">Strength</Label>
              <Input id="rx-str" value={strength} onChange={(e) => setStrength(e.target.value)} placeholder="e.g. 20%, 500mg" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-dose">Dosage *</Label>
              <Input id="rx-dose" value={dosage} onChange={(e) => setDosage(e.target.value)} required placeholder="e.g. 5 ml / 1 tablet" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-route">Route of Administration</Label>
              <Input id="rx-route" value={route} onChange={(e) => setRoute(e.target.value)} placeholder="e.g. IM, Oral, SC, Topical" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-freq">Frequency *</Label>
              <Input id="rx-freq" value={frequency} onChange={(e) => setFrequency(e.target.value)} required placeholder="e.g. Once daily" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-dur">Duration *</Label>
              <Input id="rx-dur" value={duration} onChange={(e) => setDuration(e.target.value)} required placeholder="e.g. 5 days" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-qty">Quantity</Label>
              <Input id="rx-qty" type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rx-wd">Withdrawal Period</Label>
              <Input id="rx-wd" value={withdrawalPeriod} onChange={(e) => setWithdrawalPeriod(e.target.value)} placeholder="e.g. 14 days meat / 3 days milk" />
            </div>
            <div className="flex items-center gap-2 pt-6">
              <input
                id="rx-auth"
                type="checkbox"
                checked={requiresVetAuth || Boolean(selectedProduct?.requiresPrescription)}
                disabled={Boolean(selectedProduct?.requiresPrescription)}
                onChange={(e) => setRequiresVetAuth(e.target.checked)}
                className="h-4 w-4 rounded border-sage-300 text-forest-800"
              />
              <Label htmlFor="rx-auth" className="text-xs">
                Requires veterinary authorisation (Rx-only)
              </Label>
            </div>
            <div className="space-y-1 sm:col-span-2 lg:col-span-3">
              <Label htmlFor="rx-inst">Special Instructions</Label>
              <Input id="rx-inst" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Shake well, give with food, observe withdrawal period…" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit">{isOnline ? 'Issue Prescription' : 'Save Prescription Offline'}</Button>
          </div>
        </form>
      )}

      {/* Search & Status Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-400" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search medication, patient, owner, vet…"
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="dispensed">Dispensed</option>
          <option value="amended">Amended</option>
        </Select>
      </div>

      <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-5 py-3">Patient &amp; Owner</th>
              <th className="px-5 py-3">Medication</th>
              <th className="px-5 py-3">Sig / Qty</th>
              <th className="px-5 py-3">Prescriber &amp; Auth</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {loading ? (
              <tr><td colSpan={5} className="px-5 py-10 text-center text-ink-500">Loading prescriptions…</td></tr>
            ) : filteredRows.length === 0 ? (
              <tr><td colSpan={5} className="px-5 py-10 text-center text-ink-500">No prescriptions match your criteria.</td></tr>
            ) : (
              filteredRows.map((rx) => {
                const needsAuth = Boolean((rx.requiresVetAuth || rx.productRequiresPrescription) && !rx.authorizedAt);
                return (
                  <tr key={rx.id} className={rx.status === 'amended' ? 'bg-sage-50/60 text-ink-500' : ''}>
                    <td className="px-5 py-3">
                      <p className="font-medium text-ink-900">{rx.animalName || `#${rx.animalId}`}</p>
                      <p className="font-mono text-[11px] text-ink-500">{rx.animalCode || ''}</p>
                      {rx.ownerName && <p className="text-[11px] text-ink-600">{rx.ownerName}</p>}
                    </td>
                    <td className="px-5 py-3 font-medium text-ink-900">
                      {rx.medicationName}{rx.strength ? ` (${rx.strength})` : ''}
                      {rx.withdrawalPeriod && (
                        <p className="text-[11px] font-normal text-amber-800">WD: {rx.withdrawalPeriod}</p>
                      )}
                      {rx.parentPrescriptionId && (
                        <p className="text-[11px] text-forest-800">
                          Amended from Rx #{rx.parentPrescriptionId}: {rx.amendmentReason}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {rx.dosage} {rx.route ? `(${rx.route})` : ''} · {rx.frequency} · {rx.duration} · Qty {rx.quantity}
                      {rx.instructions && <p className="text-[11px] text-ink-500">{rx.instructions}</p>}
                    </td>
                    <td className="px-5 py-3 space-y-0.5 text-[11px]">
                      <p className="capitalize font-semibold text-ink-900">{rx.status}</p>
                      <p className="font-mono text-ink-500">{rx.prescriptionDate || rx.createdAt.slice(0, 10)}</p>
                      <p className="text-ink-600">{rx.prescribedByName || 'Veterinary Staff'}</p>
                      {(rx.requiresVetAuth || rx.productRequiresPrescription) && (
                        <p className={`inline-flex items-center gap-1 font-semibold ${needsAuth ? 'text-amber-800' : 'text-forest-800'}`}>
                          {needsAuth ? <ShieldAlert className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
                          {needsAuth ? 'Pending Vet Auth' : `Auth: ${rx.authorizedByName || 'Vet'}`}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap space-x-1.5">
                      {canManage && rx.status === 'pending' && needsAuth && (
                        <Button type="button" variant="secondary" size="sm" onClick={() => void handleAuthorize(rx)}>
                          Authorise
                        </Button>
                      )}
                      {canManage && rx.status === 'pending' && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={needsAuth}
                            title={needsAuth ? 'Requires veterinary authorisation before dispensing' : undefined}
                            onClick={() => void handleDispense(rx)}
                          >
                            Dispense
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => openAmend(rx)}>
                            <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                            Amend
                          </Button>
                        </>
                      )}
                      <Button type="button" variant="ghost" size="sm" onClick={() => setPrinting(rx)}>
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      {amending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void submitAmend(e)} className="w-full max-w-lg rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-lg font-bold text-ink-900">
              Amend Prescription #{amending.id}
            </h3>
            <p className="text-xs text-ink-600">
              Original prescription #{amending.id} will be preserved as <strong>amended</strong> for clinical audit history and linked to this new version.
            </p>
            <div className="space-y-3">
              <div><Label>Reason for Amendment *</Label><Input value={amendmentReason} onChange={(e) => setAmendmentReason(e.target.value)} required placeholder="e.g. Adjusted dosage for updated body weight" /></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><Label>Medication *</Label><Input value={medicationName} onChange={(e) => setMedicationName(e.target.value)} required /></div>
                <div><Label>Strength</Label><Input value={strength} onChange={(e) => setStrength(e.target.value)} /></div>
                <div><Label>Dosage *</Label><Input value={dosage} onChange={(e) => setDosage(e.target.value)} required /></div>
                <div><Label>Route</Label><Input value={route} onChange={(e) => setRoute(e.target.value)} /></div>
                <div><Label>Frequency *</Label><Input value={frequency} onChange={(e) => setFrequency(e.target.value)} required /></div>
                <div><Label>Duration *</Label><Input value={duration} onChange={(e) => setDuration(e.target.value)} required /></div>
                <div><Label>Quantity</Label><Input type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></div>
                <div><Label>Withdrawal Period</Label><Input value={withdrawalPeriod} onChange={(e) => setWithdrawalPeriod(e.target.value)} /></div>
              </div>
              <div><Label>Instructions</Label><Input value={instructions} onChange={(e) => setInstructions(e.target.value)} /></div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setAmending(null)}>Cancel</Button>
              <Button type="submit">Save Amendment</Button>
            </div>
          </form>
        </div>
      )}

      {printing && printingAnimal && (
        <ClinicalDocumentModal
          docType="prescription"
          animal={printingAnimal}
          ownerName={printing.ownerName}
          ownerPhone={printing.ownerPhone}
          ownerLocation={printing.ownerLocation}
          prescription={printing}
          onClose={() => setPrinting(null)}
        />
      )}
    </div>
  );
}

// ============================================================
// 3. VACCINATIONS & DEWORMING MANAGER
// ============================================================
export function VaccinationsDewormingManager({
  isOnline,
  canManage,
}: {
  isOnline: boolean;
  canManage: boolean;
}) {
  const [tab, setTab] = useState<'vaccinations' | 'deworming'>('vaccinations');
  const [vaxRows, setVaxRows] = useState<VaccinationRow[]>([]);
  const [dwRows, setDwRows] = useState<DewormingRow[]>([]);
  const [patients, setPatients] = useState<AnimalPatientRow[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [reminders, setReminders] = useState<{
    vaccinationReminders: Array<{ id: number; animalName: string | null; ownerPhone: string | null; itemName: string; nextDueDate: string | null }>;
    dewormingReminders: Array<{ id: number; animalName: string | null; ownerPhone: string | null; itemName: string; nextDueDate: string | null }>;
  }>({ vaccinationReminders: [], dewormingReminders: [] });
  const [printingVax, setPrintingVax] = useState<VaccinationRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [animalId, setAnimalId] = useState('');
  const [productId, setProductId] = useState('');
  const [itemName, setItemName] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [dateAdministered, setDateAdministered] = useState(today());
  const [nextDueDate, setNextDueDate] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    const [vRes, dRes, pRes, oRes, rRes] = await Promise.all([
      authFetch('/api/clinic/vaccinations'),
      authFetch('/api/clinic/dewormings'),
      authFetch('/api/clinic/patients'),
      authFetch('/api/clinic/options'),
      authFetch('/api/clinic/reminders'),
    ]);
    if (vRes.ok) setVaxRows(((await vRes.json()) as { vaccinations: VaccinationRow[] }).vaccinations ?? []);
    if (dRes.ok) setDwRows(((await dRes.json()) as { dewormings: DewormingRow[] }).dewormings ?? []);
    if (pRes.ok) setPatients(((await pRes.json()) as { patients: AnimalPatientRow[] }).patients ?? []);
    if (oRes.ok) setProducts(((await oRes.json()) as { products: ProductOption[] }).products ?? []);
    if (rRes.ok) setReminders(await rRes.json());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const isVax = tab === 'vaccinations';
    const payload = isVax
      ? {
          animalId: Number(animalId),
          productId: productId ? Number(productId) : null,
          vaccineName: itemName.trim(),
          batchNumber: batchNumber.trim() || null,
          dateAdministered,
          nextDueDate: nextDueDate || null,
          notes: notes.trim() || null,
        }
      : {
          animalId: Number(animalId),
          productId: productId ? Number(productId) : null,
          productName: itemName.trim(),
          batchNumber: batchNumber.trim() || null,
          dateAdministered,
          nextDueDate: nextDueDate || null,
          notes: notes.trim() || null,
        };

    if (!isOnline) {
      await queueOfflineMutation(isVax ? 'vaccinations' : 'dewormings', 'create', payload);
      setNotice('Saved offline; will sync when reconnected.');
      setItemName('');
      setBatchNumber('');
      setNotes('');
      return;
    }

    const res = await authFetch(isVax ? '/api/clinic/vaccinations' : '/api/clinic/dewormings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to save record.');
      return;
    }
    setNotice(isVax ? 'Vaccination recorded.' : 'Deworming recorded.');
    setItemName('');
    setBatchNumber('');
    setNextDueDate('');
    setNotes('');
    await load();
  };

  const printingAnimal = printingVax ? patients.find((p) => p.id === printingVax.animalId) : null;
  const totalReminders = reminders.vaccinationReminders.length + reminders.dewormingReminders.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Vaccinations &amp; Deworming
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Track immunisations, deworming doses, batch numbers, upcoming reminders, and printable certificates.
          </p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant={tab === 'vaccinations' ? 'default' : 'outline'} size="sm" onClick={() => setTab('vaccinations')}>
            Vaccinations
          </Button>
          <Button type="button" variant={tab === 'deworming' ? 'default' : 'outline'} size="sm" onClick={() => setTab('deworming')}>
            Deworming
          </Button>
        </div>
      </div>

      {totalReminders > 0 && (
        <div className="rounded-lg border border-gold-300 bg-gold-50 p-4 text-xs text-ink-900">
          <p className="font-semibold">
            Upcoming / Overdue Reminders (next 30 days): {totalReminders}
          </p>
          <p className="mt-1 text-ink-700">
            Vaccinations due: {reminders.vaccinationReminders.length} · Deworming due: {reminders.dewormingReminders.length}
          </p>
        </div>
      )}

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{notice}</div>}

      {canManage && (
        <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-3 rounded-lg border border-sage-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-4">
          <Select value={animalId} onChange={(e) => setAnimalId(e.target.value)} required>
            <option value="">Select patient…</option>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>{p.tagOrName} ({p.species})</option>
            ))}
          </Select>
          <Select
            value={productId}
            onChange={(e) => {
              setProductId(e.target.value);
              const prod = products.find((x) => String(x.id) === e.target.value);
              if (prod) {
                setItemName(prod.name);
                if (prod.batchNumber) setBatchNumber(prod.batchNumber);
              }
            }}
          >
            <option value="">Link stock product (optional)</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
          <Input
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            required
            placeholder={tab === 'vaccinations' ? 'Vaccine name *' : 'Dewormer product *'}
          />
          <Input value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} placeholder="Batch number" />
          <Input type="date" value={dateAdministered} onChange={(e) => setDateAdministered(e.target.value)} required />
          <Input type="date" value={nextDueDate} onChange={(e) => setNextDueDate(e.target.value)} placeholder="Next due date" />
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)" />
          <Button type="submit">{tab === 'vaccinations' ? 'Record Vaccine' : 'Record Deworming'}</Button>
        </form>
      )}

      <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-5 py-3">Patient</th>
              <th className="px-5 py-3">{tab === 'vaccinations' ? 'Vaccine' : 'Product'}</th>
              <th className="px-5 py-3">Batch</th>
              <th className="px-5 py-3">Administered</th>
              <th className="px-5 py-3">Next Due</th>
              <th className="px-5 py-3">By</th>
              {tab === 'vaccinations' && <th className="px-5 py-3 text-right">Cert</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {tab === 'vaccinations' ? (
              vaxRows.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-ink-500">No vaccinations recorded yet.</td></tr>
              ) : (
                vaxRows.map((v) => (
                  <tr key={v.id}>
                    <td className="px-5 py-3 font-medium">{v.animalName || `#${v.animalId}`}</td>
                    <td className="px-5 py-3">{v.vaccineName}</td>
                    <td className="px-5 py-3 font-mono">{v.batchNumber || '—'}</td>
                    <td className="px-5 py-3 font-mono tabular-nums">{v.dateAdministered}</td>
                    <td className="px-5 py-3 font-mono tabular-nums">{v.nextDueDate || '—'}</td>
                    <td className="px-5 py-3">{v.administeredByName || '—'}</td>
                    <td className="px-5 py-3 text-right">
                      <Button type="button" variant="outline" size="sm" onClick={() => setPrintingVax(v)}>
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </td>
                  </tr>
                ))
              )
            ) : dwRows.length === 0 ? (
              <tr><td colSpan={6} className="px-5 py-8 text-center text-ink-500">No deworming records yet.</td></tr>
            ) : (
              dwRows.map((d) => (
                <tr key={d.id}>
                  <td className="px-5 py-3 font-medium">{d.animalName || `#${d.animalId}`}</td>
                  <td className="px-5 py-3">{d.productName}</td>
                  <td className="px-5 py-3 font-mono">{d.batchNumber || '—'}</td>
                  <td className="px-5 py-3 font-mono tabular-nums">{d.dateAdministered}</td>
                  <td className="px-5 py-3 font-mono tabular-nums">{d.nextDueDate || '—'}</td>
                  <td className="px-5 py-3">{d.administeredByName || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {printingVax && printingAnimal && (
        <ClinicalDocumentModal
          docType="vaccination_certificate"
          animal={printingAnimal}
          ownerName={printingVax.ownerName}
          ownerPhone={printingVax.ownerPhone}
          vaccination={printingVax}
          onClose={() => setPrintingVax(null)}
        />
      )}
    </div>
  );
}

// ============================================================
// 4. LABORATORY MANAGER (with Verification & Attachments)
// ============================================================
export function ClinicLaboratoryManager({ canManage }: { canManage: boolean }) {
  const [orders, setOrders] = useState<LabOrderRow[]>([]);
  const [patients, setPatients] = useState<AnimalPatientRow[]>([]);
  const [animalId, setAnimalId] = useState('');
  const [category, setCategory] = useState('Haematology');
  const [testType, setTestType] = useState('');
  const [sampleType, setSampleType] = useState('Blood');
  const [resultDraft, setResultDraft] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [lRes, pRes] = await Promise.all([
      authFetch('/api/clinic/laboratory'),
      authFetch('/api/clinic/patients'),
    ]);
    if (lRes.ok) setOrders(((await lRes.json()) as { orders: LabOrderRow[] }).orders ?? []);
    if (pRes.ok) setPatients(((await pRes.json()) as { patients: AnimalPatientRow[] }).patients ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const p = patients.find((x) => String(x.id) === animalId);
    const res = await authFetch('/api/clinic/laboratory', {
      method: 'POST',
      body: JSON.stringify({
        animalId: p ? p.id : null,
        patientName: p ? p.tagOrName : 'Walk-in sample',
        category,
        testType: testType.trim(),
        sampleType: sampleType.trim(),
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to create laboratory request.');
      return;
    }
    setTestType('');
    setNotice('Laboratory test requested.');
    await load();
  };

  const updateOrder = async (id: number, verify: boolean) => {
    setError(null);
    const res = await authFetch(`/api/clinic/laboratory/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        resultSummary: resultDraft[id] ?? undefined,
        status: verify ? 'verified' : 'completed',
        verify,
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to update laboratory order.');
      return;
    }
    setNotice(verify ? 'Lab result verified.' : 'Lab result recorded.');
    await load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">Laboratory</h1>
        <p className="mt-1 text-sm text-ink-600">
          Manage test requests, categories, diagnostic results, and clinician verification.
        </p>
      </div>
      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">{error}</div>}
      {notice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{notice}</div>}

      {canManage && (
        <form onSubmit={(e) => void submitOrder(e)} className="grid gap-3 rounded-lg border border-sage-200 bg-white p-5 sm:grid-cols-5">
          <Select value={animalId} onChange={(e) => setAnimalId(e.target.value)} required>
            <option value="">Select patient…</option>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.tagOrName} ({p.species})</option>)}
          </Select>
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="Haematology">Haematology</option>
            <option value="Parasitology">Parasitology</option>
            <option value="Microbiology">Microbiology</option>
            <option value="Biochemistry">Biochemistry</option>
            <option value="Pathology">Pathology</option>
            <option value="Other">Other</option>
          </Select>
          <Input value={testType} onChange={(e) => setTestType(e.target.value)} required placeholder="Test name (e.g. Blood Smear)" />
          <Input value={sampleType} onChange={(e) => setSampleType(e.target.value)} required placeholder="Sample (e.g. Blood, Faecal)" />
          <Button type="submit">Request Test</Button>
        </form>
      )}

      <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-5 py-3">Date</th>
              <th className="px-5 py-3">Patient</th>
              <th className="px-5 py-3">Category / Test</th>
              <th className="px-5 py-3">Result Summary</th>
              <th className="px-5 py-3">Status</th>
              {canManage && <th className="px-5 py-3 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {orders.length === 0 ? (
              <tr><td colSpan={6} className="px-5 py-8 text-center text-ink-500">No laboratory orders yet.</td></tr>
            ) : (
              orders.map((o) => (
                <tr key={o.id}>
                  <td className="px-5 py-3 font-mono tabular-nums">{o.orderedDate}</td>
                  <td className="px-5 py-3 font-medium">{o.patientName}</td>
                  <td className="px-5 py-3">
                    {o.testType}
                    <p className="text-[11px] text-ink-500">{o.category || 'General'} · {o.sampleType}</p>
                  </td>
                  <td className="px-5 py-3 min-w-[200px]">
                    {canManage && o.status !== 'verified' ? (
                      <Input
                        value={resultDraft[o.id] ?? o.resultSummary ?? ''}
                        onChange={(e) => setResultDraft((prev) => ({ ...prev, [o.id]: e.target.value }))}
                        placeholder="Enter finding…"
                      />
                    ) : (
                      o.resultSummary || 'Pending'
                    )}
                  </td>
                  <td className="px-5 py-3 capitalize">
                    {o.verifiedByName ? (
                      <span className="inline-flex items-center gap-1 text-forest-800 font-medium">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Verified
                      </span>
                    ) : (
                      o.status
                    )}
                  </td>
                  {canManage && (
                    <td className="px-5 py-3 text-right whitespace-nowrap space-x-1.5">
                      {o.status !== 'verified' && (
                        <>
                          <Button type="button" variant="outline" size="sm" onClick={() => void updateOrder(o.id, false)}>
                            Save
                          </Button>
                          <Button type="button" size="sm" onClick={() => void updateOrder(o.id, true)}>
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Verify
                          </Button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

// ============================================================
// 5. SURGERY & HOSPITALISATION MANAGER
// ============================================================
export function SurgeryHospitalisationManager({
  canManage,
  isOnline = true,
}: {
  canManage: boolean;
  isOnline?: boolean;
}) {
  const [surgeries, setSurgeries] = useState<SurgeryRow[]>([]);
  const [hosps, setHosps] = useState<HospitalisationRow[]>([]);
  const [patients, setPatients] = useState<AnimalPatientRow[]>([]);
  const [tab, setTab] = useState<'surgery' | 'inpatient'>('surgery');
  const [printingHosp, setPrintingHosp] = useState<HospitalisationRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [animalId, setAnimalId] = useState('');
  const [procedureName, setProcedureName] = useState('');
  const [surgeryDate, setSurgeryDate] = useState(today());
  const [outcome, setOutcome] = useState('');
  const [wardOrCage, setWardOrCage] = useState('General Ward');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const [sRes, hRes, pRes] = await Promise.all([
      authFetch('/api/clinic/surgeries'),
      authFetch('/api/clinic/hospitalisations'),
      authFetch('/api/clinic/patients'),
    ]);
    if (sRes.ok) setSurgeries(((await sRes.json()) as { surgeries: SurgeryRow[] }).surgeries ?? []);
    if (hRes.ok) setHosps(((await hRes.json()) as { hospitalisations: HospitalisationRow[] }).hospitalisations ?? []);
    if (pRes.ok) setPatients(((await pRes.json()) as { patients: AnimalPatientRow[] }).patients ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitSurgery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const payload = {
      animalId: Number(animalId),
      procedureName: procedureName.trim(),
      surgeryDate,
      outcome: outcome.trim() || null,
      status: outcome.trim() ? 'completed' : 'scheduled',
    };
    if (!isOnline) {
      await queueOfflineMutation('surgeries', 'create', payload);
      setProcedureName('');
      setOutcome('');
      setNotice('Surgery record saved offline; will sync automatically when reconnected.');
      return;
    }
    const res = await authFetch('/api/clinic/surgeries', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to record surgery.');
      return;
    }
    setProcedureName('');
    setOutcome('');
    setNotice('Surgery record saved.');
    await load();
  };

  const submitAdmission = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await authFetch('/api/clinic/hospitalisations', {
      method: 'POST',
      body: JSON.stringify({
        animalId: Number(animalId),
        admissionDate: today(),
        wardOrCage: wardOrCage.trim(),
        reason: reason.trim(),
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to admit patient.');
      return;
    }
    setReason('');
    setNotice('Patient admitted.');
    await load();
  };

  const discharge = async (h: HospitalisationRow) => {
    setError(null);
    const res = await authFetch(`/api/clinic/hospitalisations/${h.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        baseVersion: h.version,
        status: 'discharged',
        dischargeDate: today(),
        dischargeInstructions: 'Monitor appetite and hydration. Return if symptoms recur.',
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to discharge patient.');
      return;
    }
    setNotice('Patient discharged.');
    await load();
  };

  const printingAnimal = printingHosp ? patients.find((p) => p.id === printingHosp.animalId) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Surgery &amp; Inpatient Care
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Track surgical procedures, admissions, monitoring notes, and discharge reports.
          </p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant={tab === 'surgery' ? 'default' : 'outline'} size="sm" onClick={() => setTab('surgery')}>
            Surgeries
          </Button>
          <Button type="button" variant={tab === 'inpatient' ? 'default' : 'outline'} size="sm" onClick={() => setTab('inpatient')}>
            Hospitalisations
          </Button>
        </div>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">{error}</div>}
      {notice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{notice}</div>}

      {canManage && tab === 'surgery' && (
        <form onSubmit={(e) => void submitSurgery(e)} className="grid gap-3 rounded-lg border border-sage-200 bg-white p-5 sm:grid-cols-5">
          <Select value={animalId} onChange={(e) => setAnimalId(e.target.value)} required>
            <option value="">Select patient…</option>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.tagOrName}</option>)}
          </Select>
          <Input value={procedureName} onChange={(e) => setProcedureName(e.target.value)} required placeholder="Procedure name" />
          <Input type="date" value={surgeryDate} onChange={(e) => setSurgeryDate(e.target.value)} required />
          <Input value={outcome} onChange={(e) => setOutcome(e.target.value)} placeholder="Outcome (optional)" />
          <Button type="submit">Log Surgery</Button>
        </form>
      )}

      {canManage && tab === 'inpatient' && (
        <form onSubmit={(e) => void submitAdmission(e)} className="grid gap-3 rounded-lg border border-sage-200 bg-white p-5 sm:grid-cols-4">
          <Select value={animalId} onChange={(e) => setAnimalId(e.target.value)} required>
            <option value="">Select patient…</option>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.tagOrName}</option>)}
          </Select>
          <Input value={wardOrCage} onChange={(e) => setWardOrCage(e.target.value)} required placeholder="Ward / Cage" />
          <Input value={reason} onChange={(e) => setReason(e.target.value)} required placeholder="Reason for admission" />
          <Button type="submit">Admit Patient</Button>
        </form>
      )}

      {tab === 'surgery' ? (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Patient</th>
                <th className="px-5 py-3">Procedure</th>
                <th className="px-5 py-3">Surgeon</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {surgeries.length === 0 ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-ink-500">No surgical records yet.</td></tr>
              ) : (
                surgeries.map((s) => (
                  <tr key={s.id}>
                    <td className="px-5 py-3 font-mono tabular-nums">{s.surgeryDate}</td>
                    <td className="px-5 py-3 font-medium">{s.animalName || `#${s.animalId}`}</td>
                    <td className="px-5 py-3">{s.procedureName}</td>
                    <td className="px-5 py-3">{s.surgeonName}</td>
                    <td className="px-5 py-3 capitalize">{s.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      ) : (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-5 py-3">Admitted</th>
                <th className="px-5 py-3">Patient</th>
                <th className="px-5 py-3">Ward / Reason</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {hosps.length === 0 ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-ink-500">No hospitalisation records yet.</td></tr>
              ) : (
                hosps.map((h) => (
                  <tr key={h.id}>
                    <td className="px-5 py-3 font-mono tabular-nums">{h.admissionDate}</td>
                    <td className="px-5 py-3 font-medium">{h.animalName || `#${h.animalId}`}</td>
                    <td className="px-5 py-3">{h.wardOrCage} — {h.reason}</td>
                    <td className="px-5 py-3 capitalize">{h.status}</td>
                    <td className="px-5 py-3 text-right whitespace-nowrap space-x-2">
                      {canManage && h.status === 'admitted' && (
                        <Button type="button" size="sm" onClick={() => void discharge(h)}>Discharge</Button>
                      )}
                      <Button type="button" variant="outline" size="sm" onClick={() => setPrintingHosp(h)}>
                        Report
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {printingHosp && printingAnimal && (
        <ClinicalDocumentModal
          docType="discharge_report"
          animal={printingAnimal}
          hospitalisation={printingHosp}
          onClose={() => setPrintingHosp(null)}
        />
      )}
    </div>
  );
}
