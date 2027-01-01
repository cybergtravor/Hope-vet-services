/**
 * @fileoverview Unified Animal Patient Profile view (`AnimalProfileView`).
 * Displays owner/farm details, QR code identifier, consultations, prescriptions,
 * vaccinations, dewormings, lab orders, surgeries, hospitalisations, attachments,
 * and scheduled follow-ups loaded from `GET /api/clinic/patients/:id/profile`.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarPlus,
  Edit3,
  FileText,
  History,
  Paperclip,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { isOnlineNow } from '@/src/lib/connectivity.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import type {
  AnimalProfileBundle,
  ConsultationRow,
  HospitalisationRow,
  PrescriptionRow,
  VaccinationRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { ClinicalDocumentModal, type ClinicalDocType } from './ClinicalDocuments.tsx';

type ProfileTab =
  | 'overview'
  | 'history'
  | 'consultations'
  | 'diagnoses'
  | 'prescriptions'
  | 'vaccinations'
  | 'deworming'
  | 'laboratory'
  | 'surgery'
  | 'attachments'
  | 'follow_ups'
  | 'audit';

const PROFILE_TABS: Array<{ id: ProfileTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'history', label: 'Medical History' },
  { id: 'consultations', label: 'Consultations' },
  { id: 'diagnoses', label: 'Diagnoses' },
  { id: 'prescriptions', label: 'Prescriptions' },
  { id: 'vaccinations', label: 'Vaccinations' },
  { id: 'deworming', label: 'Deworming' },
  { id: 'laboratory', label: 'Laboratory Results' },
  { id: 'surgery', label: 'Surgery' },
  { id: 'attachments', label: 'Attachments' },
  { id: 'follow_ups', label: 'Follow-up Visits' },
  { id: 'audit', label: 'Audit Log' },
];

interface AnimalProfileViewProps {
  animalId: number;
  canManagePatients: boolean;
  onBack: () => void;
  onOpenConsultations?: (animalId: number) => void;
}

export function AnimalProfileView({
  animalId,
  canManagePatients,
  onBack,
  onOpenConsultations,
}: AnimalProfileViewProps) {
  const [bundle, setBundle] = useState<AnimalProfileBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProfileTab>('overview');
  const [qrDataUrl, setQrDataUrl] = useState('');

  // Document print modal state
  const [docState, setDocState] = useState<{
    type: ClinicalDocType;
    consultation?: ConsultationRow | null;
    prescription?: PrescriptionRow | null;
    vaccination?: VaccinationRow | null;
    hospitalisation?: HospitalisationRow | null;
  } | null>(null);

  // Attachment form
  const [attTitle, setAttTitle] = useState('');
  const [attCategory, setAttCategory] = useState<'photo' | 'lab' | 'xray' | 'document' | 'consent' | 'other'>('photo');
  const [attNotes, setAttNotes] = useState('');
  const [attUrl, setAttUrl] = useState('');
  const [uploading, setUploading] = useState(false);

  // Follow-up form
  const [fuDate, setFuDate] = useState('');
  const [fuReason, setFuReason] = useState('');
  const [fuNotes, setFuNotes] = useState('');

  // Admission form
  const [admitWard, setAdmitWard] = useState('General Ward');
  const [admitReason, setAdmitReason] = useState('');
  const [dischargeNotes, setDischargeNotes] = useState<Record<number, string>>({});

  // Inline edit patient details / allergies / warnings
  const [editingPatient, setEditingPatient] = useState(false);
  const [editWeight, setEditWeight] = useState('');
  const [editStatus, setEditStatus] = useState('active');
  const [editAllergies, setEditAllergies] = useState('');
  const [editWarnings, setEditWarnings] = useState('');
  const [editHistorySummary, setEditHistorySummary] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingPatient, setSavingPatient] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    const loadOfflineBundle = async (): Promise<boolean> => {
      const [cachedAnimals, cachedCusts, cachedFarms, cachedCons, cachedRx, cachedVax, cachedDwm, cachedSurg] =
        await Promise.all([
          offlineDb.animals.toArray(),
          offlineDb.customers.toArray(),
          offlineDb.farms.toArray(),
          offlineDb.consultations.toArray(),
          offlineDb.prescriptions.toArray(),
          offlineDb.vaccinations.toArray(),
          offlineDb.dewormings.toArray(),
          offlineDb.surgeries.toArray(),
        ]);
      const match =
        animalId > 0
          ? cachedAnimals.find((a) => a.serverId === animalId)
          : cachedAnimals[Math.abs(animalId) - 1];
      if (!match) return false;
      const ad = match.data as Record<string, unknown>;
      const ownerRec = cachedCusts.find((c) => c.serverId === Number(ad['customerId'] ?? 0));
      const farmRec = cachedFarms.find((f) => f.serverId === Number(ad['farmId'] ?? 0));
      const targetId = match.serverId ?? animalId;
      const offlineBundle: AnimalProfileBundle = {
        animal: {
          ...(ad as Record<string, unknown>),
          id: targetId,
          animalCode: String(ad['animalCode'] ?? `HVS-${targetId}`),
          tagOrName: String(ad['tagOrName'] ?? 'Patient'),
          species: String(ad['species'] ?? 'Dog'),
          status: String(ad['status'] ?? 'active'),
        } as unknown as AnimalProfileBundle['animal'],
        owner: ownerRec
          ? ({ ...(ownerRec.data as Record<string, unknown>), id: ownerRec.serverId ?? 0 } as unknown as AnimalProfileBundle['owner'])
          : null,
        farm: farmRec
          ? ({ ...(farmRec.data as Record<string, unknown>), id: farmRec.serverId ?? 0 } as unknown as AnimalProfileBundle['farm'])
          : null,
        consultations: cachedCons
          .filter((r) => Number((r.data as Record<string, unknown>)['animalId']) === targetId)
          .map((r) => ({ ...(r.data as Record<string, unknown>), id: r.serverId ?? 0 }) as unknown as ConsultationRow),
        prescriptions: cachedRx
          .filter((r) => Number((r.data as Record<string, unknown>)['animalId']) === targetId)
          .map((r) => ({ ...(r.data as Record<string, unknown>), id: r.serverId ?? 0 }) as unknown as PrescriptionRow),
        vaccinations: cachedVax
          .filter((r) => Number((r.data as Record<string, unknown>)['animalId']) === targetId)
          .map((r) => ({ ...(r.data as Record<string, unknown>), id: r.serverId ?? 0 }) as unknown as VaccinationRow),
        dewormings: cachedDwm
          .filter((r) => Number((r.data as Record<string, unknown>)['animalId']) === targetId)
          .map((r) => ({ ...(r.data as Record<string, unknown>), id: r.serverId ?? 0 }) as unknown as AnimalProfileBundle['dewormings'][number]),
        surgeries: cachedSurg
          .filter((r) => Number((r.data as Record<string, unknown>)['animalId']) === targetId)
          .map((r) => ({ ...(r.data as Record<string, unknown>), id: r.serverId ?? 0 }) as unknown as AnimalProfileBundle['surgeries'][number]),
        labOrders: [],
        hospitalisations: [],
        attachments: [],
        followUpVisits: [],
      };
      setBundle(offlineBundle);
      const code = offlineBundle.animal.animalCode || `HVS-${targetId}`;
      QRCode.toDataURL(`HVS:${code}|${offlineBundle.animal.tagOrName}|${offlineBundle.animal.species}`, {
        width: 180,
        margin: 1,
        color: { dark: '#1B4332', light: '#FFFFFF' },
      })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(''));
      setNotice('Offline mode — displaying locally cached clinical profile and pending updates.');
      return true;
    };

    if (!isOnlineNow() || animalId < 0) {
      const ok = await loadOfflineBundle();
      if (!ok) setError('Animal profile is not available in this device cache yet.');
      setLoading(false);
      return;
    }

    try {
      const res = await authFetch(`/api/clinic/patients/${animalId}/profile`);
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Unable to load animal profile.');
      }
      const data = (await res.json()) as AnimalProfileBundle;
      setBundle(data);
      const code = data.animal.animalCode || `HVS-${data.animal.id}`;
      QRCode.toDataURL(`HVS:${code}|${data.animal.tagOrName}|${data.animal.species}`, {
        width: 180,
        margin: 1,
        color: { dark: '#1B4332', light: '#FFFFFF' },
      })
        .then(setQrDataUrl)
        .catch(() => setQrDataUrl(''));
    } catch (err) {
      const ok = await loadOfflineBundle().catch(() => false);
      if (!ok) setError(err instanceof Error ? err.message : 'Unable to load animal profile.');
    } finally {
      setLoading(false);
    }
  }, [animalId]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleFileUpload = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      setError('Attachment must be 2 MB or smaller.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('File read failed'));
        reader.readAsDataURL(file);
      });
      const res = await authFetch('/api/clinic/uploads', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, purpose: 'attachment' }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error || 'Upload failed.');
      setAttUrl(data.url);
      if (!attTitle) setAttTitle(file.name.replace(/\.[^.]+$/, ''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const submitAttachment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attUrl || !attTitle.trim()) return;
    setError(null);
    try {
      const res = await authFetch(`/api/clinic/patients/${animalId}/attachments`, {
        method: 'POST',
        body: JSON.stringify({
          title: attTitle.trim(),
          category: attCategory,
          fileUrl: attUrl,
          notes: attNotes.trim() || null,
        }),
      });
      if (!res.ok) throw new Error('Unable to save attachment.');
      setAttTitle('');
      setAttNotes('');
      setAttUrl('');
      setNotice('Attachment saved to patient file.');
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save attachment.');
    }
  };

  const submitFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fuDate || !fuReason.trim()) return;
    try {
      const res = await authFetch(`/api/clinic/patients/${animalId}/follow-ups`, {
        method: 'POST',
        body: JSON.stringify({ dueDate: fuDate, reason: fuReason.trim(), notes: fuNotes.trim() || null }),
      });
      if (!res.ok) throw new Error('Unable to schedule follow-up.');
      setFuDate('');
      setFuReason('');
      setFuNotes('');
      setNotice('Follow-up visit scheduled.');
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule follow-up.');
    }
  };

  const updateFollowUpStatus = async (id: number, status: 'completed' | 'missed' | 'cancelled') => {
    const res = await authFetch(`/api/clinic/follow-ups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    if (res.ok) await loadProfile();
  };

  const submitAdmission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!admitReason.trim()) return;
    const res = await authFetch('/api/clinic/hospitalisations', {
      method: 'POST',
      body: JSON.stringify({
        animalId,
        admissionDate: clinicToday(),
        wardOrCage: admitWard.trim() || 'General Ward',
        reason: admitReason.trim(),
      }),
    });
    if (res.ok) {
      setAdmitReason('');
      setNotice('Patient admitted for monitoring.');
      await loadProfile();
    }
  };

  const handleDischarge = async (h: HospitalisationRow) => {
    const res = await authFetch(`/api/clinic/hospitalisations/${h.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        baseVersion: h.version,
        status: 'discharged',
        dischargeDate: clinicToday(),
        dischargeInstructions: dischargeNotes[h.id] || 'Continue prescribed care and return for follow-up.',
      }),
    });
    if (res.status === 409) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Conflict detected. Refreshing profile.');
      await loadProfile();
      return;
    }
    if (res.ok) {
      setNotice('Patient discharged.');
      await loadProfile();
    }
  };

  const openPatientEditor = () => {
    if (!bundle) return;
    setEditWeight(bundle.animal.weightKg ?? '');
    setEditStatus(bundle.animal.status || 'active');
    setEditAllergies(bundle.animal.allergies ?? '');
    setEditWarnings(bundle.animal.medicalWarnings ?? '');
    setEditHistorySummary(bundle.animal.medicalHistorySummary ?? '');
    setEditNotes(bundle.animal.notes ?? '');
    setEditingPatient(true);
  };

  const handleSavePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle) return;
    setSavingPatient(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/clinic/patients/${animalId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          baseVersion: bundle.animal.version,
          weightKg: editWeight.trim() ? Number(editWeight) : null,
          status: editStatus,
          allergies: editAllergies.trim() || null,
          medicalWarnings: editWarnings.trim() || null,
          medicalHistorySummary: editHistorySummary.trim() || null,
          notes: editNotes.trim() || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 409) {
        setError(data.error || 'Record was modified elsewhere. Refreshing latest version.');
        await loadProfile();
        setEditingPatient(false);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Unable to update patient details.');
      setEditingPatient(false);
      setNotice('Patient details and medical warnings updated (logged in Audit Log).');
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update patient details.');
    } finally {
      setSavingPatient(false);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-600">
        Loading animal medical file…
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="space-y-4">
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Patients
        </Button>
        <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-800">
          {error || 'Animal patient not found.'}
        </div>
      </div>
    );
  }

  const { animal, owner, farm } = bundle;
  const diagnoses = bundle.consultations.filter((c) => c.diagnosis && c.diagnosis.trim().length > 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Patients
          </Button>
          <div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                {animal.tagOrName}
              </h1>
              <span className="font-mono text-xs font-semibold text-forest-800 tabular-nums">
                {animal.animalCode || `ID #${animal.id}`}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-ink-600">
              {animal.species}
              {animal.breed ? ` · ${animal.breed}` : ''} · Owner: {owner?.fullName || '—'}
              {farm ? ` · Farm: ${farm.farmName}` : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void loadProfile()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDocState({ type: 'medical_report' })}
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Medical Report
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDocState({ type: 'treatment_summary' })}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Treatment Summary
          </Button>
          {onOpenConsultations && (
            <Button type="button" size="sm" onClick={() => onOpenConsultations(animal.id)}>
              New Consultation
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900" role="status">
          {notice}
        </div>
      )}

      {/* Prominent Allergies & Medical Warnings Alert Banner */}
      {(animal.allergies || animal.medicalWarnings) && (
        <div
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-start justify-between gap-3"
          role="alert"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5">
              {animal.allergies && (
                <p><strong>Allergies:</strong> {animal.allergies}</p>
              )}
              {animal.medicalWarnings && (
                <p><strong>Medical Warnings:</strong> {animal.medicalWarnings}</p>
              )}
            </div>
          </div>
          {canManagePatients && !editingPatient && (
            <button
              type="button"
              onClick={() => {
                setTab('overview');
                openPatientEditor();
              }}
              className="text-[11px] font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-700"
            >
              Update Warnings
            </button>
          )}
        </div>
      )}

      {/* 12-Tab Navigation */}
      <div className="flex gap-1 overflow-x-auto border-b border-sage-200 pb-px" role="tablist">
        {PROFILE_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
              tab === t.id
                ? 'border-forest-800 text-forest-900 font-semibold'
                : 'border-transparent text-ink-600 hover:text-ink-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 'overview' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-lg border border-sage-200 bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-start gap-5">
              {animal.photoUrl ? (
                <img
                  src={animal.photoUrl}
                  alt={animal.tagOrName}
                  className="h-28 w-28 rounded-lg border border-sage-200 object-cover"
                />
              ) : (
                <div className="flex h-28 w-28 items-center justify-center rounded-lg border border-dashed border-sage-300 bg-sage-50 text-xs text-ink-400">
                  No photo
                </div>
              )}
              <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-3">
                <div><dt className="text-ink-500">Animal ID</dt><dd className="font-mono font-semibold tabular-nums">{animal.animalCode || `#${animal.id}`}</dd></div>
                <div><dt className="text-ink-500">Species</dt><dd className="font-medium">{animal.species}</dd></div>
                <div><dt className="text-ink-500">Breed</dt><dd className="font-medium">{animal.breed || '—'}</dd></div>
                <div><dt className="text-ink-500">Sex</dt><dd className="capitalize font-medium">{animal.sex.replace('_', ' ')}</dd></div>
                <div><dt className="text-ink-500">DOB / Est. Age</dt><dd className="font-medium">{animal.dateOfBirth || animal.estimatedAge || '—'}</dd></div>
                <div><dt className="text-ink-500">Weight</dt><dd className="font-mono font-medium tabular-nums">{animal.weightKg ? `${animal.weightKg} kg` : '—'}</dd></div>
                <div><dt className="text-ink-500">Colour</dt><dd className="font-medium">{animal.colorOrMarkings || '—'}</dd></div>
                <div><dt className="text-ink-500">Microchip / Tag</dt><dd className="font-mono font-medium">{animal.microchipOrTag || '—'}</dd></div>
                <div><dt className="text-ink-500">Registered</dt><dd className="font-mono font-medium">{animal.registrationDate || animal.createdAt.slice(0, 10)}</dd></div>
                <div className="col-span-2 sm:col-span-3"><dt className="text-ink-500">Identification Marks</dt><dd className="font-medium">{animal.identificationMarks || '—'}</dd></div>
                <div><dt className="text-ink-500">Status</dt><dd className="capitalize font-semibold text-forest-800">{animal.status}</dd></div>
                <div><dt className="text-ink-500">Group / Flock</dt><dd className="font-medium">{animal.isGroupOrFlock ? `Flock (${animal.headCount})` : 'Individual'}</dd></div>
                <div><dt className="text-ink-500">Record Version</dt><dd className="font-mono font-medium tabular-nums">v{animal.version}</dd></div>
              </dl>
            </div>

            {canManagePatients && !editingPatient && (
              <div className="flex justify-end border-t border-sage-100 pt-3">
                <Button type="button" variant="outline" size="sm" onClick={openPatientEditor}>
                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit Allergies, Warnings &amp; Summary
                </Button>
              </div>
            )}

            {editingPatient && canManagePatients && (
              <form
                onSubmit={(e) => void handleSavePatient(e)}
                className="rounded-md border border-sage-200 bg-sage-50/50 p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <p className="font-display text-sm font-bold text-ink-900">
                    Update Patient Record (v{animal.version})
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingPatient(false)}
                    className="text-ink-500 hover:text-ink-900"
                  >
                    Cancel
                  </button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="ep-weight">Weight (kg)</Label>
                    <Input id="ep-weight" type="number" step="0.01" min="0" value={editWeight} onChange={(e) => setEditWeight(e.target.value)} />
                  </div>
                  <div>
                    <Label htmlFor="ep-status">Status</Label>
                    <Select id="ep-status" value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
                      <option value="active">Active</option>
                      <option value="deceased">Deceased</option>
                      <option value="transferred">Transferred</option>
                      <option value="archived">Archived</option>
                    </Select>
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="ep-allergies">Known Allergies</Label>
                    <Input id="ep-allergies" value={editAllergies} onChange={(e) => setEditAllergies(e.target.value)} placeholder="Drug or environmental allergies" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="ep-warnings">Important Medical Warnings</Label>
                    <Input id="ep-warnings" value={editWarnings} onChange={(e) => setEditWarnings(e.target.value)} placeholder="Pregnancy, withdrawal period, aggression, chronic condition" />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="ep-history">Relevant Medical History</Label>
                    <Textarea id="ep-history" rows={2} value={editHistorySummary} onChange={(e) => setEditHistorySummary(e.target.value)} />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="ep-notes">Clinical Notes</Label>
                    <Textarea id="ep-notes" rows={2} value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setEditingPatient(false)}>Cancel</Button>
                  <Button type="submit" size="sm" disabled={savingPatient}>
                    {savingPatient ? 'Saving…' : 'Save Changes'}
                  </Button>
                </div>
              </form>
            )}

            <div className="grid gap-4 border-t border-sage-100 pt-4 text-xs sm:grid-cols-2">
              <div>
                <p className="font-semibold text-ink-900">Allergies</p>
                <p className="mt-1 text-ink-700 leading-relaxed">{animal.allergies || 'None recorded'}</p>
              </div>
              <div>
                <p className="font-semibold text-ink-900">Important Medical Warnings</p>
                <p className="mt-1 text-ink-700 leading-relaxed">{animal.medicalWarnings || 'None recorded'}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="font-semibold text-ink-900">Relevant Medical History Summary</p>
                <p className="mt-1 text-ink-700 leading-relaxed">{animal.medicalHistorySummary || 'No baseline medical history summary recorded.'}</p>
              </div>
              {animal.notes && (
                <div className="sm:col-span-2">
                  <p className="font-semibold text-ink-900">Clinical Notes</p>
                  <p className="mt-1 text-ink-700 leading-relaxed">{animal.notes}</p>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-lg border border-sage-200 bg-white p-5 text-center space-y-3">
              <p className="text-xs font-semibold text-ink-900">Patient QR Code</p>
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt={`QR code for ${animal.animalCode || animal.tagOrName}`}
                  className="mx-auto h-36 w-36 rounded border border-sage-200 p-1.5"
                />
              )}
              <p className="font-mono text-xs text-forest-900 tabular-nums">
                {animal.animalCode || `HVS-${animal.id}`}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => setDocState({ type: 'medical_report' })}
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Print Patient Card / Report
              </Button>
            </div>

            <div className="rounded-lg border border-sage-200 bg-white p-5 text-xs space-y-2">
              <p className="font-semibold text-ink-900">Owner &amp; Farm</p>
              <p><strong>Owner:</strong> {owner?.fullName || '—'}</p>
              <p><strong>Phone:</strong> <span className="font-mono tabular-nums">{owner?.phone || '—'}</span></p>
              <p><strong>Location:</strong> {owner?.location || '—'}</p>
              {farm && (
                <div className="border-t border-sage-100 pt-2">
                  <p><strong>Farm:</strong> {farm.farmName}</p>
                  <p><strong>Farm Location:</strong> {farm.location}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <section className="rounded-lg border border-sage-200 bg-white p-6 space-y-3">
          <h2 className="font-display text-base font-bold text-ink-900">Chronological Medical History</h2>
          {bundle.consultations.length === 0 && bundle.vaccinations.length === 0 && bundle.surgeries.length === 0 ? (
            <p className="text-xs text-ink-500">No medical history events logged yet.</p>
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {[
                ...bundle.consultations.map((c) => ({
                  key: `c-${c.id}`,
                  date: c.visitDate,
                  kind: 'Consultation',
                  summary: `${c.presentingComplaint}${c.diagnosis ? ` — Diagnosis: ${c.diagnosis}` : ''}`,
                })),
                ...bundle.vaccinations.map((v) => ({
                  key: `v-${v.id}`,
                  date: v.dateAdministered,
                  kind: 'Vaccination',
                  summary: `${v.vaccineName}${v.batchNumber ? ` (Batch ${v.batchNumber})` : ''}`,
                })),
                ...bundle.dewormings.map((d) => ({
                  key: `d-${d.id}`,
                  date: d.dateAdministered,
                  kind: 'Deworming',
                  summary: `${d.productName}${d.batchNumber ? ` (Batch ${d.batchNumber})` : ''}`,
                })),
                ...bundle.surgeries.map((s) => ({
                  key: `s-${s.id}`,
                  date: s.surgeryDate,
                  kind: 'Surgery',
                  summary: `${s.procedureName} (${s.status})`,
                })),
              ]
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((ev) => (
                  <li key={ev.key} className="flex flex-wrap items-baseline justify-between gap-2 py-3">
                    <div>
                      <span className="font-semibold text-forest-800">{ev.kind}</span>
                      <p className="text-ink-700 mt-0.5">{ev.summary}</p>
                    </div>
                    <span className="font-mono text-ink-500 tabular-nums">{ev.date}</span>
                  </li>
                ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'consultations' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Complaint &amp; Symptoms</th>
                <th className="px-5 py-3">Vitals</th>
                <th className="px-5 py-3">Diagnosis &amp; Vet</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Report</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {bundle.consultations.length === 0 ? (
                <tr><td colSpan={6} className="px-5 py-8 text-center text-ink-500">No consultations recorded.</td></tr>
              ) : (
                bundle.consultations.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-3 font-mono tabular-nums">{c.visitDate}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium text-ink-900">{c.presentingComplaint}</p>
                      {c.symptoms && <p className="text-[11px] text-ink-600">Symptoms: {c.symptoms}</p>}
                    </td>
                    <td className="px-5 py-3 text-ink-600 font-mono text-[11px]">
                      {[c.temperatureC && `${c.temperatureC}°C`, c.pulseBpm && `${c.pulseBpm}bpm`, c.respiratoryRateRpm && `${c.respiratoryRateRpm}rpm`, c.weightKg && `${c.weightKg}kg`].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-5 py-3">
                      <p>{c.diagnosis || '—'}</p>
                      {(c.attendingVetName || c.signedByName) && (
                        <p className="text-[11px] text-ink-500">Vet: {c.signedByName || c.attendingVetName}</p>
                      )}
                    </td>
                    <td className="px-5 py-3 capitalize text-forest-800">{c.status}</td>
                    <td className="px-5 py-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setDocState({ type: 'consultation_report', consultation: c })}
                      >
                        Print
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'diagnoses' && (
        <section className="rounded-lg border border-sage-200 bg-white p-6 space-y-3">
          <h2 className="font-display text-base font-bold text-ink-900">Recorded Diagnoses</h2>
          {diagnoses.length === 0 ? (
            <p className="text-xs text-ink-500">No diagnoses recorded yet.</p>
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {diagnoses.map((c) => (
                <li key={c.id} className="py-3 space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>{c.diagnosis}</span>
                    <span className="font-mono text-ink-500 tabular-nums">{c.visitDate}</span>
                  </div>
                  {c.treatmentPlan && <p className="text-ink-600">Plan: {c.treatmentPlan}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'prescriptions' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-5 py-3">Medication</th>
                <th className="px-5 py-3">Dose &amp; Route</th>
                <th className="px-5 py-3">Prescriber &amp; Date</th>
                <th className="px-5 py-3">Status / Auth</th>
                <th className="px-5 py-3">Print</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {bundle.prescriptions.length === 0 ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-ink-500">No prescriptions issued.</td></tr>
              ) : (
                bundle.prescriptions.map((rx) => (
                  <tr key={rx.id} className={rx.status === 'amended' ? 'bg-sage-50/60 text-ink-500' : ''}>
                    <td className="px-5 py-3 font-medium">
                      {rx.medicationName} {rx.strength ? `(${rx.strength})` : ''}
                      <p className="text-[11px] font-normal text-ink-600">{rx.frequency} · {rx.duration}</p>
                      {rx.withdrawalPeriod && (
                        <p className="text-[11px] font-normal text-amber-800">Withdrawal: {rx.withdrawalPeriod}</p>
                      )}
                      {rx.parentPrescriptionId && (
                        <p className="text-[11px] text-forest-800">
                          Amendment of Rx #{rx.parentPrescriptionId}: {rx.amendmentReason}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {rx.dosage}{rx.route ? ` · ${rx.route}` : ''}
                      {rx.instructions && <p className="text-[11px] text-ink-500">{rx.instructions}</p>}
                    </td>
                    <td className="px-5 py-3 text-[11px]">
                      <p className="font-mono text-ink-700">{rx.prescriptionDate || rx.createdAt.slice(0, 10)}</p>
                      <p className="text-ink-600">{rx.prescribedByName || 'Veterinary Staff'}</p>
                    </td>
                    <td className="px-5 py-3 space-y-1">
                      <span className="capitalize block font-medium">{rx.status}</span>
                      {rx.requiresVetAuth && (
                        <span className={`inline-flex items-center gap-1 text-[10px] font-semibold ${rx.authorizedAt ? 'text-forest-800' : 'text-amber-800'}`}>
                          {rx.authorizedAt ? <ShieldCheck className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
                          {rx.authorizedAt ? `Auth: ${rx.authorizedByName || 'Vet'}` : 'Awaiting Vet Auth'}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setDocState({ type: 'prescription', prescription: rx })}
                      >
                        Print Rx
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'vaccinations' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-5 py-3">Vaccine</th>
                <th className="px-5 py-3">Batch</th>
                <th className="px-5 py-3">Given</th>
                <th className="px-5 py-3">Next Due</th>
                <th className="px-5 py-3">By</th>
                <th className="px-5 py-3">Certificate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {bundle.vaccinations.length === 0 ? (
                <tr><td colSpan={6} className="px-5 py-8 text-center text-ink-500">No vaccinations recorded.</td></tr>
              ) : (
                bundle.vaccinations.map((v) => (
                  <tr key={v.id}>
                    <td className="px-5 py-3 font-medium">{v.vaccineName}</td>
                    <td className="px-5 py-3 font-mono">{v.batchNumber || '—'}</td>
                    <td className="px-5 py-3 font-mono tabular-nums">{v.dateAdministered}</td>
                    <td className="px-5 py-3 font-mono tabular-nums">{v.nextDueDate || '—'}</td>
                    <td className="px-5 py-3">{v.administeredByName || '—'}</td>
                    <td className="px-5 py-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setDocState({ type: 'vaccination_certificate', vaccination: v })}
                      >
                        Print Cert
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'deworming' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-5 py-3">Product</th>
                <th className="px-5 py-3">Batch</th>
                <th className="px-5 py-3">Given</th>
                <th className="px-5 py-3">Next Due</th>
                <th className="px-5 py-3">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {bundle.dewormings.length === 0 ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-ink-500">No deworming treatments recorded.</td></tr>
              ) : (
                bundle.dewormings.map((d) => (
                  <tr key={d.id}>
                    <td className="px-5 py-3 font-medium">{d.productName}</td>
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
      )}

      {tab === 'laboratory' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-5 py-3">Category</th>
                <th className="px-5 py-3">Test</th>
                <th className="px-5 py-3">Sample</th>
                <th className="px-5 py-3">Result</th>
                <th className="px-5 py-3">Verification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {bundle.labOrders.length === 0 ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-ink-500">No laboratory orders recorded.</td></tr>
              ) : (
                bundle.labOrders.map((l) => (
                  <tr key={l.id}>
                    <td className="px-5 py-3">{l.category || 'General'}</td>
                    <td className="px-5 py-3 font-medium">{l.testType}</td>
                    <td className="px-5 py-3">{l.sampleType}</td>
                    <td className="px-5 py-3">{l.resultSummary || 'Pending'}</td>
                    <td className="px-5 py-3 capitalize">
                      {l.verifiedByName ? `Verified (${l.verifiedByName})` : l.status}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'surgery' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <div className="border-b border-sage-100 px-5 py-3 font-display text-sm font-bold text-ink-900">
              Surgical Records
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Procedure</th>
                  <th className="px-5 py-3">Surgeon</th>
                  <th className="px-5 py-3">Outcome</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {bundle.surgeries.length === 0 ? (
                  <tr><td colSpan={5} className="px-5 py-8 text-center text-ink-500">No surgeries recorded.</td></tr>
                ) : (
                  bundle.surgeries.map((s) => (
                    <tr key={s.id}>
                      <td className="px-5 py-3 font-mono tabular-nums">{s.surgeryDate}</td>
                      <td className="px-5 py-3 font-medium">{s.procedureName}</td>
                      <td className="px-5 py-3">{s.surgeonName}</td>
                      <td className="px-5 py-3">{s.outcome || '—'}</td>
                      <td className="px-5 py-3 capitalize">{s.status}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>

          <section className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
            <h3 className="font-display text-sm font-bold text-ink-900">Hospitalisation &amp; Discharge</h3>
            {canManagePatients && (
              <form onSubmit={(e) => void submitAdmission(e)} className="grid gap-3 rounded-md border border-sage-100 bg-sage-50/50 p-4 sm:grid-cols-4">
                <Input value={admitWard} onChange={(e) => setAdmitWard(e.target.value)} placeholder="Ward / Cage" required />
                <Input className="sm:col-span-2" value={admitReason} onChange={(e) => setAdmitReason(e.target.value)} placeholder="Reason for admission" required />
                <Button type="submit" size="sm">Admit Patient</Button>
              </form>
            )}
            {bundle.hospitalisations.length === 0 ? (
              <p className="text-xs text-ink-500">No hospitalisation records yet.</p>
            ) : (
              <div className="space-y-3">
                {bundle.hospitalisations.map((h) => (
                  <div key={h.id} className="rounded-md border border-sage-200 p-4 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink-900">
                        {h.wardOrCage} · Admitted {h.admissionDate}
                        {h.dischargeDate ? ` · Discharged ${h.dischargeDate}` : ''}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="capitalize font-medium text-forest-800">{h.status}</span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setDocState({ type: 'discharge_report', hospitalisation: h })}
                        >
                          Discharge Report
                        </Button>
                      </div>
                    </div>
                    <p className="text-ink-700">{h.reason}</p>
                    {h.status === 'admitted' && canManagePatients && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        <Input
                          className="flex-1 min-w-[200px]"
                          value={dischargeNotes[h.id] ?? ''}
                          onChange={(e) => setDischargeNotes((prev) => ({ ...prev, [h.id]: e.target.value }))}
                          placeholder="Discharge instructions…"
                        />
                        <Button type="button" size="sm" onClick={() => void handleDischarge(h)}>
                          Discharge
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'attachments' && (
        <section className="rounded-lg border border-sage-200 bg-white p-6 space-y-5">
          {canManagePatients && (
            <form onSubmit={(e) => void submitAttachment(e)} className="grid gap-3 rounded-md border border-sage-200 bg-sage-50/50 p-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="att-title">Title</Label>
                <Input id="att-title" value={attTitle} onChange={(e) => setAttTitle(e.target.value)} required placeholder="e.g. X-ray left forelimb" />
              </div>
              <div>
                <Label htmlFor="att-cat">Category</Label>
                <Select id="att-cat" value={attCategory} onChange={(e) => setAttCategory(e.target.value as typeof attCategory)}>
                  <option value="photo">Photograph</option>
                  <option value="lab">Lab Report</option>
                  <option value="xray">X-ray / Imaging</option>
                  <option value="document">Document</option>
                  <option value="consent">Consent Form</option>
                  <option value="other">Other</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="att-file">Upload JPEG / PNG / WebP / PDF (max 2 MB)</Label>
                <input
                  id="att-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileUpload(f);
                  }}
                  className="mt-1 block w-full text-xs text-ink-600"
                />
                {uploading && <p className="mt-1 text-[11px] text-forest-800">Uploading…</p>}
                {attUrl && <p className="mt-1 text-[11px] text-forest-800">Ready: {attUrl}</p>}
              </div>
              <div>
                <Label htmlFor="att-notes">Notes (optional)</Label>
                <Input id="att-notes" value={attNotes} onChange={(e) => setAttNotes(e.target.value)} placeholder="Brief context" />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" size="sm" disabled={!attUrl || uploading}>
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Save Attachment
                </Button>
              </div>
            </form>
          )}
          {bundle.attachments.length === 0 ? (
            <p className="text-xs text-ink-500">No files attached to this patient record yet.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {bundle.attachments.map((att) => (
                <li key={att.id} className="rounded-md border border-sage-200 p-4 text-xs space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-ink-900">
                    <Paperclip className="h-3.5 w-3.5 text-forest-800 shrink-0" aria-hidden="true" />
                    <span className="truncate">{att.title}</span>
                  </div>
                  <p className="capitalize text-ink-500">{att.category} · {att.uploadedByName || 'Staff'}</p>
                  {att.notes && <p className="text-ink-600">{att.notes}</p>}
                  <a
                    href={att.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block font-medium text-forest-800 hover:underline underline-offset-4"
                  >
                    Open File
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'follow_ups' && (
        <section className="rounded-lg border border-sage-200 bg-white p-6 space-y-5">
          {canManagePatients && (
            <form onSubmit={(e) => void submitFollowUp(e)} className="grid gap-3 rounded-md border border-sage-200 bg-sage-50/50 p-4 sm:grid-cols-4">
              <div>
                <Label htmlFor="fu-date">Due Date</Label>
                <Input id="fu-date" type="date" value={fuDate} onChange={(e) => setFuDate(e.target.value)} required />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="fu-reason">Reason</Label>
                <Input id="fu-reason" value={fuReason} onChange={(e) => setFuReason(e.target.value)} required placeholder="e.g. Recheck wound healing" />
              </div>
              <div className="flex items-end">
                <Button type="submit" size="sm" className="w-full">
                  <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Schedule
                </Button>
              </div>
              <div className="sm:col-span-4">
                <Textarea value={fuNotes} onChange={(e) => setFuNotes(e.target.value)} rows={2} placeholder="Additional notes (optional)" />
              </div>
            </form>
          )}
          {bundle.followUpVisits.length === 0 ? (
            <p className="text-xs text-ink-500">No follow-up visits scheduled.</p>
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {bundle.followUpVisits.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-semibold text-ink-900">{f.reason}</p>
                    <p className="font-mono text-ink-500 tabular-nums">Due: {f.dueDate} · <span className="capitalize font-sans">{f.status}</span></p>
                  </div>
                  {f.status === 'scheduled' && canManagePatients && (
                    <div className="flex gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => void updateFollowUpStatus(f.id, 'completed')}>
                        Complete
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => void updateFollowUpStatus(f.id, 'missed')}>
                        Missed
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'audit' && (
        <section className="rounded-lg border border-sage-200 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-forest-800" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-ink-900">
                Immutable Clinical Audit Log
              </h2>
            </div>
            <span className="text-[11px] text-ink-500">Append-only · Records cannot be silently overwritten</span>
          </div>
          {!bundle.auditLogs || bundle.auditLogs.length === 0 ? (
            <p className="text-xs text-ink-500">No audit entries recorded yet for this patient.</p>
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {bundle.auditLogs.map((log) => (
                <li key={log.id} className="py-3 space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-ink-900 capitalize">
                      {log.entityType.replace('_', ' ')} #{log.entityId} — {log.action.replace('_', ' ')}
                    </span>
                    <span className="font-mono text-[11px] text-ink-500 tabular-nums">
                      {new Date(log.createdAt).toLocaleString('en-UG')}
                    </span>
                  </div>
                  <p className="text-ink-700">
                    By <strong>{log.actorName}</strong>{' '}
                    <span className="capitalize text-ink-500">({log.actorRole.replace('_', ' ')})</span>
                  </p>
                  {log.reason && (
                    <p className="rounded bg-sage-50 px-2.5 py-1 text-[11px] text-forest-900">
                      <strong>Reason / Note:</strong> {log.reason}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {docState && (
        <ClinicalDocumentModal
          docType={docState.type}
          animal={animal}
          ownerName={owner?.fullName}
          ownerPhone={owner?.phone}
          ownerLocation={owner?.location}
          farmName={farm?.farmName}
          profileBundle={bundle}
          consultation={docState.consultation}
          prescription={docState.prescription}
          vaccination={docState.vaccination}
          hospitalisation={docState.hospitalisation}
          onClose={() => setDocState(null)}
        />
      )}
    </div>
  );
}
