/**
 * @fileoverview Customer Portal feature views:
 * - `CustomerAnimalsView`: Register/edit pets or livestock, upload photos, and view/print QR digital health passports.
 * - `CustomerAppointmentsView`: Book, reschedule, or cancel appointments (enforcing 2-hour window) and submit on-call requests; queues offline via `customerScoped: true`.
 * - `CustomerShopView`: Browse approved public veterinary shop products.
 * - `CustomerFinanceView`: Read-only view of personal invoices, payment verification statuses, and outstanding UGX balance.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  FileText,
  ImagePlus,
  MessageCircle,
  PackageSearch,
  PawPrint,
  Phone,
  Plus,
  Printer,
  QrCode,
  Receipt,
  Search,
  ShoppingBag,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { DEFAULT_SERVICE_PAGES, FULL_SHOP_CATEGORIES, ON_CALL_SCENARIOS } from '@/src/config/services-catalog.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import {
  formatUrgencyLabel,
  getRequestLifecycleBadge,
  getUrgencyBadgeClass,
} from '@/src/lib/request-status.ts';
import { queueOfflineMutation, queuePendingFileUpload } from '@/src/lib/sync-engine.ts';
import { createMutationId, formatUgx } from '@/src/lib/utils.ts';
import {
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_TIME_SLOTS,
  SERVICE_REQUEST_STATUS_LABELS,
  type CustomerAnimalPassportBundle,
  type CustomerAnimalRecord,
  type CustomerAppointmentRow,
  type CustomerInvoiceRow,
  type CustomerPaymentRow,
  type CustomerProfileInfo,
  type CustomerServiceRequestRow,
  type PublicProduct,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';

const SPECIES_OPTIONS = ['Dog', 'Cat', 'Cattle', 'Goat', 'Sheep', 'Pig', 'Poultry', 'Horse', 'Rabbit', 'Other'];

const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  mtn_momo: 'MTN Mobile Money',
  airtel_money: 'Airtel Money',
  bank: 'Bank Transfer',
  card: 'Card',
  credit: 'Credit',
};

function todayIso(): string {
  return clinicToday();
}

// ============================================================
// 1. ANIMAL MANAGEMENT & HEALTH PASSPORTS
// ============================================================
export function CustomerAnimalsView({
  animals,
  pendingAnimals,
  isOnline,
  onRefresh,
  onOpenBookForAnimal,
  cachePassport,
  readCachedPassport,
}: {
  animals: CustomerAnimalRecord[];
  pendingAnimals: Array<{ clientMutationId: string; data: Record<string, unknown> }>;
  isOnline: boolean;
  onRefresh: () => Promise<void>;
  onOpenBookForAnimal: (animal: CustomerAnimalRecord) => void;
  cachePassport: (animalId: number, passport: CustomerAnimalPassportBundle) => Promise<void>;
  readCachedPassport: (animalId: number) => Promise<CustomerAnimalPassportBundle | null>;
}) {
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<CustomerAnimalRecord | null>(null);
  const [tagOrName, setTagOrName] = useState('');
  const [species, setSpecies] = useState('Dog');
  const [breed, setBreed] = useState('');
  const [sex, setSex] = useState<'male' | 'female' | 'unknown'>('unknown');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [estimatedAge, setEstimatedAge] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [colorOrMarkings, setColorOrMarkings] = useState('');
  const [identificationMarks, setIdentificationMarks] = useState('');
  const [microchipOrTag, setMicrochipOrTag] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [isGroupOrFlock, setIsGroupOrFlock] = useState(false);
  const [headCount, setHeadCount] = useState('1');
  const [notes, setNotes] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Passport / Records modal
  const [activePassport, setActivePassport] = useState<CustomerAnimalPassportBundle | null>(null);
  const [passportLoading, setPassportLoading] = useState(false);
  const [passportTab, setPassportTab] = useState<'passport' | 'records' | 'vaccinations'>('passport');

  const resetForm = () => {
    setEditing(null);
    setTagOrName('');
    setSpecies('Dog');
    setBreed('');
    setSex('unknown');
    setDateOfBirth('');
    setEstimatedAge('');
    setWeightKg('');
    setColorOrMarkings('');
    setIdentificationMarks('');
    setMicrochipOrTag('');
    setPhotoUrl('');
    setIsGroupOrFlock(false);
    setHeadCount('1');
    setNotes('');
  };

  const openEdit = (a: CustomerAnimalRecord) => {
    setEditing(a);
    setTagOrName(a.tagOrName);
    setSpecies(a.species);
    setBreed(a.breed ?? '');
    setSex((a.sex === 'male' || a.sex === 'female' ? a.sex : 'unknown'));
    setDateOfBirth(a.dateOfBirth ?? '');
    setEstimatedAge(a.estimatedAge ?? '');
    setWeightKg(a.weightKg ?? '');
    setColorOrMarkings(a.colorOrMarkings ?? '');
    setIdentificationMarks(a.identificationMarks ?? '');
    setMicrochipOrTag(a.microchipOrTag ?? '');
    setPhotoUrl(a.photoUrl ?? '');
    setIsGroupOrFlock(Boolean(a.isGroupOrFlock));
    setHeadCount(String(a.headCount || 1));
    setNotes(a.notes ?? '');
    setShowForm(true);
    setError(null);
    setNotice(null);
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please choose a JPEG, PNG, or WebP photograph.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Photograph must be 2 MB or smaller.');
      return;
    }
    if (!isOnline) {
      setError('Uploading animal photographs requires an internet connection.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });
      const res = await authFetch('/api/customer/uploads/animal-photo', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error ?? 'Upload failed.');
      setPhotoUrl(data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload photo.');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const basePayload = {
        tagOrName: tagOrName.trim(),
        species,
        breed: breed.trim() || null,
        sex,
        dateOfBirth: dateOfBirth || null,
        estimatedAge: estimatedAge.trim() || null,
        weightKg: weightKg.trim() ? Number(weightKg) : null,
        colorOrMarkings: colorOrMarkings.trim() || null,
        identificationMarks: identificationMarks.trim() || null,
        microchipOrTag: microchipOrTag.trim() || null,
        photoUrl: photoUrl.trim() || null,
        isGroupOrFlock,
        headCount: isGroupOrFlock ? Math.max(1, Number(headCount) || 1) : 1,
        notes: notes.trim() || null,
      };

      if (editing) {
        if (!isOnline) {
          setError('Updating existing animal profiles requires an internet connection.');
          return;
        }
        const res = await authFetch(`/api/customer/animals/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(basePayload),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Unable to update animal.');
        setNotice(`${tagOrName.trim()} updated successfully.`);
        setShowForm(false);
        resetForm();
        await onRefresh();
      } else {
        const clientMutationId = createMutationId();
        if (!isOnline) {
          await queueOfflineMutation(
            'animals',
            'create',
            { ...basePayload, customerScoped: true },
            clientMutationId,
          );
          setNotice('Animal registration saved locally on this device. It is NOT confirmed until synced with Hope Veterinary Services.');
          setShowForm(false);
          resetForm();
          await onRefresh();
        } else {
          const res = await authFetch('/api/customer/animals', {
            method: 'POST',
            body: JSON.stringify({ ...basePayload, clientMutationId }),
          });
          const data = (await res.json()) as { animal?: CustomerAnimalRecord; error?: string };
          if (!res.ok) throw new Error(data.error ?? 'Unable to register animal.');
          setNotice(`${data.animal?.tagOrName ?? 'Animal'} registered (${data.animal?.animalCode ?? ''}).`);
          setShowForm(false);
          resetForm();
          await onRefresh();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save animal.');
    } finally {
      setBusy(false);
    }
  };

  const openPassport = async (animal: CustomerAnimalRecord, initialTab: 'passport' | 'records' | 'vaccinations' = 'passport') => {
    setPassportTab(initialTab);
    setPassportLoading(true);
    setError(null);
    try {
      if (isOnline) {
        const res = await authFetch(`/api/customer/animals/${animal.id}/passport`);
        const data = (await res.json()) as { passport?: CustomerAnimalPassportBundle; error?: string };
        if (!res.ok || !data.passport) throw new Error(data.error ?? 'Unable to load records.');
        setActivePassport(data.passport);
        await cachePassport(animal.id, data.passport);
      } else {
        const cached = await readCachedPassport(animal.id);
        if (cached) {
          setActivePassport(cached);
        } else {
          setError('No offline copy of this animal’s health passport is saved on this device yet. Connect once to sync it.');
        }
      }
    } catch (err) {
      const cached = await readCachedPassport(animal.id);
      if (cached) setActivePassport(cached);
      else setError(err instanceof Error ? err.message : 'Unable to open health passport.');
    } finally {
      setPassportLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h2 className="font-display text-xl font-bold text-ink-900">My Animals & Health Passports</h2>
          <p className="mt-1 text-sm text-ink-600">
            Register pets, livestock, or flocks, upload photos, and view authorised clinic records.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            resetForm();
            setShowForm((v) => !v);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Register Animal
        </Button>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 print:hidden" role="alert">{error}</div>}
      {notice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900 print:hidden" role="status">{notice}</div>}

      {showForm && (
        <form onSubmit={(e) => void handleSubmit(e)} className="rounded-xl border border-sage-200 bg-white p-5 sm:p-6 space-y-4 print:hidden">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-ink-900">
              {editing ? `Update ${editing.tagOrName}` : 'Register New Animal or Flock'}
            </h3>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close form">
              <X className="h-4 w-4 text-ink-500" />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="ca-name">Animal Name or Tag *</Label>
              <Input id="ca-name" required value={tagOrName} onChange={(e) => setTagOrName(e.target.value)} placeholder="e.g. Bella or Cow #14" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-species">Species *</Label>
              <Select id="ca-species" value={species} onChange={(e) => setSpecies(e.target.value)}>
                {SPECIES_OPTIONS.map((sp) => <option key={sp} value={sp}>{sp}</option>)}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-breed">Breed</Label>
              <Input id="ca-breed" value={breed} onChange={(e) => setBreed(e.target.value)} placeholder="Optional" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-sex">Sex</Label>
              <Select id="ca-sex" value={sex} onChange={(e) => setSex(e.target.value as 'male' | 'female' | 'unknown')}>
                <option value="unknown">Unknown / Mixed flock</option>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-dob">Date of Birth</Label>
              <Input id="ca-dob" type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-age">Estimated Age</Label>
              <Input id="ca-age" value={estimatedAge} onChange={(e) => setEstimatedAge(e.target.value)} placeholder="e.g. 2 years" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-weight">Weight (kg)</Label>
              <Input id="ca-weight" type="number" step="0.1" min="0" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-color">Colour</Label>
              <Input id="ca-color" value={colorOrMarkings} onChange={(e) => setColorOrMarkings(e.target.value)} placeholder="e.g. Black & white" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-chip">Microchip / Ear Tag</Label>
              <Input id="ca-chip" value={microchipOrTag} onChange={(e) => setMicrochipOrTag(e.target.value)} placeholder="Optional" />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 items-start">
            <div className="space-y-1">
              <Label htmlFor="ca-marks">Identification Marks</Label>
              <Input id="ca-marks" value={identificationMarks} onChange={(e) => setIdentificationMarks(e.target.value)} placeholder="Distinct markings or scars" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ca-photo">Animal Photograph (JPEG/PNG/WebP, max 2 MB)</Label>
              <div className="flex items-center gap-3">
                <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-sage-200 bg-sage-50 px-3.5 text-xs font-medium text-ink-800 hover:bg-sage-100">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {uploading ? 'Uploading…' : 'Upload Photo'}
                  <input id="ca-photo" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void handlePhotoSelect(e)} disabled={uploading || !isOnline} />
                </label>
                {photoUrl && (
                  <img src={photoUrl} alt="Preview" className="h-10 w-10 rounded-md border border-sage-200 object-cover" />
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex items-center gap-2 text-xs text-ink-700">
              <input type="checkbox" checked={isGroupOrFlock} onChange={(e) => setIsGroupOrFlock(e.target.checked)} className="h-4 w-4 accent-forest-800" />
              This is a group / flock (e.g. poultry layers, herd)
            </label>
            {isGroupOrFlock && (
              <div className="flex items-center gap-2">
                <Label htmlFor="ca-count" className="text-xs">Count</Label>
                <Input id="ca-count" type="number" min="1" className="h-8 w-24 text-xs" value={headCount} onChange={(e) => setHeadCount(e.target.value)} />
              </div>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="ca-notes">Additional Notes</Label>
            <Textarea id="ca-notes" className="min-h-[68px]" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Feeding habits, allergies, or housing notes…" />
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit" disabled={busy || uploading}>
              {busy ? 'Saving…' : editing ? 'Save Changes' : !isOnline ? 'Save Locally (Unconfirmed)' : 'Register Animal'}
            </Button>
          </div>
        </form>
      )}

      {/* Pending Offline Animals */}
      {pendingAnimals.length > 0 && (
        <div className="space-y-2 print:hidden">
          {pendingAnimals.map((pa) => (
            <div key={pa.clientMutationId} className="flex items-center justify-between gap-3 rounded-lg border border-gold-300 bg-gold-50 px-4 py-3 text-xs">
              <div className="flex items-center gap-2.5">
                <WifiOff className="h-4 w-4 text-gold-700 shrink-0" />
                <div>
                  <p className="font-semibold text-ink-900">
                    {String(pa.data['tagOrName'] ?? 'New Animal')} · {String(pa.data['species'] ?? '')}
                  </p>
                  <p className="text-ink-600">Saved locally — pending sync, not yet confirmed by the clinic.</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {animals.length === 0 ? (
        <div className="rounded-xl border border-sage-200 bg-white p-10 text-center print:hidden">
          <PawPrint className="mx-auto h-8 w-8 text-sage-400" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-ink-900">No animals registered yet</p>
          <p className="mt-1 text-xs text-ink-500">Add your pets, livestock, or poultry flock to track vaccinations and health passports.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:hidden">
          {animals.map((a) => (
            <article key={a.id} className="flex flex-col rounded-xl border border-sage-200 bg-white overflow-hidden">
              <div className="flex items-center gap-3.5 p-4 border-b border-sage-100">
                {a.photoUrl ? (
                  <img src={a.photoUrl} alt={a.tagOrName} className="h-14 w-14 rounded-lg object-cover border border-sage-200 shrink-0" />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-sage-100 text-forest-800 shrink-0">
                    <Camera className="h-5 w-5" aria-hidden="true" />
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-ink-900 truncate">{a.tagOrName}</h3>
                  <p className="text-xs text-ink-600">
                    {a.species}{a.breed ? ` · ${a.breed}` : ''}
                    {a.isGroupOrFlock ? ` · ${a.headCount} head` : ''}
                  </p>
                  <p className="font-mono text-[11px] text-forest-800">{a.animalCode || `ID-${a.id}`}</p>
                </div>
              </div>

              <div className="p-4 text-xs text-ink-600 space-y-1 flex-1">
                <p>Sex: <span className="capitalize text-ink-900">{a.sex}</span> · Age: <span className="text-ink-900">{a.estimatedAge || a.dateOfBirth || '—'}</span></p>
                <p>Weight: <span className="font-mono text-ink-900">{a.weightKg ? `${a.weightKg} kg` : '—'}</span> · Tag: <span className="font-mono text-ink-900">{a.microchipOrTag || '—'}</span></p>
              </div>

              <div className="grid grid-cols-2 gap-1.5 border-t border-sage-100 bg-sage-50/40 p-3">
                <Button type="button" size="sm" className="h-8 text-[11px]" onClick={() => void openPassport(a, 'passport')}>
                  <QrCode className="h-3 w-3" aria-hidden="true" />
                  Health Passport
                </Button>
                <Button type="button" variant="outline" size="sm" className="h-8 text-[11px]" onClick={() => void openPassport(a, 'records')}>
                  <FileText className="h-3 w-3" aria-hidden="true" />
                  Records
                </Button>
                <Button type="button" variant="ghost" size="sm" className="h-8 text-[11px]" onClick={() => openEdit(a)}>
                  Edit Details
                </Button>
                <Button type="button" variant="ghost" size="sm" className="h-8 text-[11px] text-forest-800" onClick={() => onOpenBookForAnimal(a)}>
                  Book Visit
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {passportLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40">
          <div className="rounded-lg bg-white px-6 py-4 text-xs font-medium text-ink-700 shadow-lg">
            Loading authorised health records…
          </div>
        </div>
      )}

      {/* Animal Health Passport & Authorised Medical Records Modal */}
      {activePassport && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-900/50 p-3 sm:p-6 overflow-y-auto print:static print:bg-white print:p-0">
          <div className="w-full max-w-3xl rounded-xl border border-sage-200 bg-white p-6 sm:p-8 shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sage-200 pb-4 mb-5 print:hidden">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'passport', label: 'Health Passport' },
                    { id: 'records', label: `Medical Records (${activePassport.consultations.length})` },
                    { id: 'vaccinations', label: `Vaccines & Deworming (${activePassport.vaccinations.length + activePassport.dewormings.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setPassportTab(t.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                      passportTab === t.id ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-100'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Print
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setActivePassport(null)}>
                  Close
                </Button>
              </div>
            </div>

            {/* Branded Passport Header (Always shown for printing) */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-forest-800 pb-5">
              <div className="flex items-start gap-3">
                <img src="/icon.svg" alt={BUSINESS.name} className="h-12 w-12 rounded-md border border-sage-200 p-1" />
                <div>
                  <h3 className="font-display text-lg font-bold text-forest-900">{BUSINESS.name}</h3>
                  <p className="text-xs text-ink-600">{BUSINESS.location}</p>
                  <p className="text-xs font-mono text-ink-600">{BUSINESS.phones[0].display} · {BUSINESS.phones[1].display}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-400">Animal Health Passport</p>
                  <p className="font-mono text-sm font-bold text-forest-900">{activePassport.animal.animalCode || `ID-${activePassport.animal.id}`}</p>
                </div>
                {activePassport.qrDataUrl && (
                  <img src={activePassport.qrDataUrl} alt="Animal passport QR code" className="h-16 w-16 rounded border border-sage-200" />
                )}
              </div>
            </div>

            {(passportTab === 'passport') && (
              <div className="mt-5 space-y-5 text-xs">
                <div className="grid gap-4 sm:grid-cols-2 rounded-lg bg-sage-50 p-4">
                  <div className="space-y-1">
                    <p className="font-semibold uppercase tracking-wider text-[10px] text-ink-400">Animal Details</p>
                    <p className="text-sm font-bold text-ink-900">{activePassport.animal.tagOrName}</p>
                    <p>{activePassport.animal.species}{activePassport.animal.breed ? ` · ${activePassport.animal.breed}` : ''}</p>
                    <p>Sex: <span className="capitalize">{activePassport.animal.sex}</span> · Age: {activePassport.animal.estimatedAge || activePassport.animal.dateOfBirth || '—'}</p>
                    <p>Colour: {activePassport.animal.colorOrMarkings || '—'} · Marks: {activePassport.animal.identificationMarks || '—'}</p>
                    <p>Tag / Microchip: <span className="font-mono">{activePassport.animal.microchipOrTag || '—'}</span></p>
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold uppercase tracking-wider text-[10px] text-ink-400">Registered Owner</p>
                    <p className="text-sm font-bold text-ink-900">{activePassport.customer.fullName}</p>
                    <p className="font-mono">{activePassport.customer.phone || '—'}</p>
                    <p>{activePassport.customer.email || '—'}</p>
                    <p>{activePassport.customer.location || '—'}</p>
                  </div>
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-ink-900 mb-2">Immunisation Record</h4>
                  {activePassport.vaccinations.length === 0 ? (
                    <p className="text-ink-500">No vaccinations recorded yet.</p>
                  ) : (
                    <table className="w-full text-left text-xs border border-sage-200 rounded-md overflow-hidden">
                      <thead className="bg-sage-50 text-ink-600">
                        <tr><th className="px-3 py-2">Vaccine</th><th className="px-3 py-2">Batch</th><th className="px-3 py-2">Given</th><th className="px-3 py-2">Next Due</th></tr>
                      </thead>
                      <tbody className="divide-y divide-sage-100">
                        {activePassport.vaccinations.map((v) => (
                          <tr key={v.id}>
                            <td className="px-3 py-2 font-medium text-ink-900">{v.vaccineName}</td>
                            <td className="px-3 py-2 font-mono">{v.batchNumber || '—'}</td>
                            <td className="px-3 py-2 font-mono">{v.dateAdministered}</td>
                            <td className="px-3 py-2 font-mono text-forest-800">{v.nextDueDate || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-ink-900 mb-2">Deworming History</h4>
                  {activePassport.dewormings.length === 0 ? (
                    <p className="text-ink-500">No deworming treatments recorded yet.</p>
                  ) : (
                    <table className="w-full text-left text-xs border border-sage-200 rounded-md overflow-hidden">
                      <thead className="bg-sage-50 text-ink-600">
                        <tr><th className="px-3 py-2">Product</th><th className="px-3 py-2">Given</th><th className="px-3 py-2">Next Due</th></tr>
                      </thead>
                      <tbody className="divide-y divide-sage-100">
                        {activePassport.dewormings.map((d) => (
                          <tr key={d.id}>
                            <td className="px-3 py-2 font-medium text-ink-900">{d.productName}</td>
                            <td className="px-3 py-2 font-mono">{d.dateAdministered}</td>
                            <td className="px-3 py-2 font-mono text-forest-800">{d.nextDueDate || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {passportTab === 'records' && (
              <div className="mt-5 space-y-5 text-xs">
                <div>
                  <h4 className="font-display text-sm font-bold text-ink-900 mb-2">Authorised Consultations</h4>
                  {activePassport.consultations.length === 0 ? (
                    <p className="text-ink-500">No signed consultations released yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {activePassport.consultations.map((c) => (
                        <div key={c.id} className="rounded-lg border border-sage-200 p-4 space-y-1.5">
                          <div className="flex flex-wrap justify-between gap-2">
                            <span className="font-semibold text-ink-900">{c.presentingComplaint}</span>
                            <span className="font-mono text-ink-500">{c.visitDate} · {c.signedByName || 'Veterinarian'}</span>
                          </div>
                          {c.diagnosis && <p><strong>Diagnosis:</strong> {c.diagnosis}</p>}
                          {c.treatmentPlan && <p><strong>Treatment Plan:</strong> {c.treatmentPlan}</p>}
                          {c.followUpRecommendations && <p><strong>Follow-Up Guidance:</strong> {c.followUpRecommendations}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="font-display text-sm font-bold text-ink-900 mb-2">Treatment Instructions & Prescriptions</h4>
                  {activePassport.prescriptions.length === 0 ? (
                    <p className="text-ink-500">No prescriptions recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {activePassport.prescriptions.map((rx) => (
                        <div key={rx.id} className="rounded-lg border border-sage-200 bg-sage-50/40 p-3.5 space-y-1">
                          <p className="font-semibold text-ink-900">
                            {rx.medicationName}{rx.strength ? ` (${rx.strength})` : ''} · <span className="capitalize font-normal text-forest-800">{rx.status}</span>
                          </p>
                          <p className="text-ink-700">
                            Dosage: {rx.dosage} · {rx.frequency} · {rx.duration}{rx.route ? ` · ${rx.route}` : ''}
                          </p>
                          {rx.withdrawalPeriod && <p className="text-gold-800 font-medium">Withdrawal period: {rx.withdrawalPeriod}</p>}
                          {rx.instructions && <p className="text-ink-600">{rx.instructions}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {passportTab === 'vaccinations' && (
              <div className="mt-5 space-y-4 text-xs">
                <h4 className="font-display text-sm font-bold text-ink-900">Vaccinations</h4>
                {activePassport.vaccinations.length === 0 ? (
                  <p className="text-ink-500">No vaccinations recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {activePassport.vaccinations.map((v) => (
                      <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sage-200 p-3">
                        <div>
                          <p className="font-semibold text-ink-900">{v.vaccineName}</p>
                          <p className="text-ink-500">Batch: {v.batchNumber || '—'} · By: {v.administeredByName || 'Clinic Staff'}</p>
                        </div>
                        <div className="text-right font-mono">
                          <p>Given: {v.dateAdministered}</p>
                          <p className="text-forest-800">Due: {v.nextDueDate || '—'}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <h4 className="font-display text-sm font-bold text-ink-900 pt-2">Deworming</h4>
                {activePassport.dewormings.length === 0 ? (
                  <p className="text-ink-500">No deworming entries recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {activePassport.dewormings.map((d) => (
                      <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sage-200 p-3">
                        <div>
                          <p className="font-semibold text-ink-900">{d.productName}</p>
                          <p className="text-ink-500">By: {d.administeredByName || 'Clinic Staff'}</p>
                        </div>
                        <div className="text-right font-mono">
                          <p>Given: {d.dateAdministered}</p>
                          <p className="text-forest-800">Due: {d.nextDueDate || '—'}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <p className="mt-6 border-t border-sage-100 pt-3 text-center text-[11px] text-ink-500">
              Authorised summary generated by {BUSINESS.name}. Always consult a veterinary professional before administering medication.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 2. APPOINTMENTS, RESCHEDULING, CANCELLATION & ON-CALL
// ============================================================
export function CustomerAppointmentsView({
  profile,
  animals,
  appointments,
  requests,
  pendingAppointments,
  pendingRequests,
  preselectedAnimal,
  isOnline,
  onRefresh,
}: {
  profile: CustomerProfileInfo;
  animals: CustomerAnimalRecord[];
  appointments: CustomerAppointmentRow[];
  requests: CustomerServiceRequestRow[];
  pendingAppointments: Array<{ clientMutationId: string; data: Record<string, unknown> }>;
  pendingRequests: Array<{ clientMutationId: string; data: Record<string, unknown> }>;
  preselectedAnimal: CustomerAnimalRecord | null;
  isOnline: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'book' | 'on_call'>('book');
  const [showForm, setShowForm] = useState(Boolean(preselectedAnimal));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Appointment Form
  const [animalName, setAnimalName] = useState(preselectedAnimal?.tagOrName ?? '');
  const [animalSpecies, setAnimalSpecies] = useState(preselectedAnimal?.species ?? 'Dog');
  const [serviceType, setServiceType] = useState(DEFAULT_SERVICE_PAGES[0]?.title ?? 'General Veterinary Consultations');
  const [apptDate, setApptDate] = useState(todayIso());
  const [apptTime, setApptTime] = useState('10:00');
  const [location, setLocation] = useState(profile.location || 'Abaita Ababiri, Entebbe');
  const [description, setDescription] = useState('');
  const [takenSlots, setTakenSlots] = useState<string[]>([]);
  const apptFileRef = useRef<HTMLInputElement | null>(null);
  const [apptPhotoUrl, setApptPhotoUrl] = useState<string | null>(null);
  const [apptOfflineFile, setApptOfflineFile] = useState<File | null>(null);
  const [apptOfflinePreview, setApptOfflinePreview] = useState<string | null>(null);
  const [uploadingApptPhoto, setUploadingApptPhoto] = useState(false);

  // On-call Form
  const [ocAnimalName, setOcAnimalName] = useState(preselectedAnimal?.tagOrName ?? '');
  const [ocAnimalType, setOcAnimalType] = useState(preselectedAnimal?.species ?? 'Cattle');
  const [ocCount, setOcCount] = useState('1');
  const [ocScenario, setOcScenario] = useState<string>(ON_CALL_SCENARIOS[0]);
  const [ocUrgency, setOcUrgency] = useState<'routine' | 'soon' | 'urgent' | 'emergency'>('urgent');
  const [ocContactMethod, setOcContactMethod] = useState<'phone' | 'whatsapp'>('phone');
  const [ocLocation, setOcLocation] = useState(profile.location || '');
  const [ocNotes, setOcNotes] = useState('');
  const ocFileRef = useRef<HTMLInputElement | null>(null);
  const [ocPhotoUrl, setOcPhotoUrl] = useState<string | null>(null);
  const [ocOfflineFile, setOcOfflineFile] = useState<File | null>(null);
  const [ocOfflinePreview, setOcOfflinePreview] = useState<string | null>(null);
  const [uploadingOcPhoto, setUploadingOcPhoto] = useState(false);

  // Reschedule / Cancel modals
  const [reschedTarget, setReschedTarget] = useState<CustomerAppointmentRow | null>(null);
  const [reschedDate, setReschedDate] = useState(todayIso());
  const [reschedTime, setReschedTime] = useState('10:00');
  const [reschedReason, setReschedReason] = useState('');

  useEffect(() => {
    return () => {
      if (apptOfflinePreview) URL.revokeObjectURL(apptOfflinePreview);
    };
  }, [apptOfflinePreview]);

  useEffect(() => {
    return () => {
      if (ocOfflinePreview) URL.revokeObjectURL(ocOfflinePreview);
    };
  }, [ocOfflinePreview]);

  const clearApptPhoto = () => {
    setApptPhotoUrl(null);
    setApptOfflineFile(null);
    if (apptOfflinePreview) {
      URL.revokeObjectURL(apptOfflinePreview);
      setApptOfflinePreview(null);
    }
    if (apptFileRef.current) apptFileRef.current.value = '';
  };

  const clearOcPhoto = () => {
    setOcPhotoUrl(null);
    setOcOfflineFile(null);
    if (ocOfflinePreview) {
      URL.revokeObjectURL(ocOfflinePreview);
      setOcOfflinePreview(null);
    }
    if (ocFileRef.current) ocFileRef.current.value = '';
  };

  const handlePhotoUpload = async (
    file: File | undefined,
    kind: 'appointments' | 'service_requests',
  ) => {
    if (!file) return;
    setError(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please select a JPEG, PNG, or WebP photograph.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Photograph must be 2 MB or smaller.');
      return;
    }
    const setOnlineUrl = kind === 'appointments' ? setApptPhotoUrl : setOcPhotoUrl;
    const setOfflineFile = kind === 'appointments' ? setApptOfflineFile : setOcOfflineFile;
    const setOfflinePrev = kind === 'appointments' ? setApptOfflinePreview : setOcOfflinePreview;
    const prevUrl = kind === 'appointments' ? apptOfflinePreview : ocOfflinePreview;
    const setUploading = kind === 'appointments' ? setUploadingApptPhoto : setUploadingOcPhoto;
    const inputRef = kind === 'appointments' ? apptFileRef : ocFileRef;

    if (!isOnline) {
      if (prevUrl) URL.revokeObjectURL(prevUrl);
      setOnlineUrl(null);
      setOfflineFile(file);
      setOfflinePrev(URL.createObjectURL(file));
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    setUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });
      const res = await authFetch('/api/customer/uploads/animal-photo', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
      if (!res.ok) throw new Error('Unable to upload photograph.');
      const data = (await res.json()) as { url: string };
      if (prevUrl) URL.revokeObjectURL(prevUrl);
      setOfflineFile(null);
      setOfflinePrev(null);
      setOnlineUrl(data.url);
    } catch {
      if (prevUrl) URL.revokeObjectURL(prevUrl);
      setOnlineUrl(null);
      setOfflineFile(file);
      setOfflinePrev(URL.createObjectURL(file));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  useEffect(() => {
    if (preselectedAnimal) {
      setAnimalName(preselectedAnimal.tagOrName);
      setAnimalSpecies(preselectedAnimal.species);
      setOcAnimalName(preselectedAnimal.tagOrName);
      setOcAnimalType(preselectedAnimal.species);
      setMode('book');
      setShowForm(true);
    }
  }, [preselectedAnimal]);

  useEffect(() => {
    if (!isOnline || !apptDate) return;
    fetch(`/api/public/appointments/availability?date=${encodeURIComponent(apptDate)}`)
      .then((r) => (r.ok ? r.json() : { bookedSlots: [] }))
      .then((d: { bookedSlots?: string[] }) => setTakenSlots(d.bookedSlots ?? []))
      .catch(() => setTakenSlots([]));
  }, [apptDate, isOnline]);

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const clientMutationId = createMutationId();
    const payload = {
      animalName: animalName.trim(),
      animalSpecies,
      serviceType,
      appointmentDate: apptDate,
      appointmentTime: apptTime,
      location: location.trim(),
      description: description.trim(),
      photoUrl: apptPhotoUrl || null,
    };
    const pendingFile = apptOfflineFile;
    try {
      if (!isOnline) {
        await queueOfflineMutation('appointments', 'create', { ...payload, customerScoped: true }, clientMutationId);
        if (pendingFile) {
          await queuePendingFileUpload({
            entityType: 'appointments',
            entityMutationId: clientMutationId,
            file: pendingFile,
            fileName: pendingFile.name,
            mimeType: pendingFile.type || 'image/jpeg',
          });
        }
        setNotice('Waiting for internet — appointment request saved on this device and NOT confirmed yet.');
      } else {
        const res = await authFetch('/api/customer/appointments', {
          method: 'POST',
          body: JSON.stringify({ ...payload, clientMutationId }),
        });
        const data = (await res.json()) as { appointment?: CustomerAppointmentRow; error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Unable to request appointment.');
        setNotice(`Received by clinic (${data.appointment?.bookingRef ?? ''}). Status: Pending review.`);
      }
      setDescription('');
      clearApptPhoto();
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit booking.');
    } finally {
      setBusy(false);
    }
  };

  const handleOnCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    const clientMutationId = createMutationId();
    const payload = {
      requestKind: 'on_call' as const,
      location: ocLocation.trim(),
      animalName: ocAnimalName.trim() || null,
      animalType: ocAnimalType,
      animalCount: Math.max(1, Number(ocCount) || 1),
      serviceType: ocScenario,
      urgency: ocUrgency,
      preferredContactMethod: ocContactMethod,
      notes: ocNotes.trim() || null,
      photoUrl: ocPhotoUrl || null,
    };
    const pendingFile = ocOfflineFile;
    try {
      if (!isOnline) {
        await queueOfflineMutation('service_requests', 'create', { ...payload, customerScoped: true }, clientMutationId);
        if (pendingFile) {
          await queuePendingFileUpload({
            entityType: 'service_requests',
            entityMutationId: clientMutationId,
            file: pendingFile,
            fileName: pendingFile.name,
            mimeType: pendingFile.type || 'image/jpeg',
          });
        }
        setNotice('Waiting for internet — on-call request saved on this device and NOT confirmed. Please call +256 766 781 392 for emergencies.');
      } else {
        const res = await authFetch('/api/customer/service-requests', {
          method: 'POST',
          body: JSON.stringify({ ...payload, clientMutationId }),
        });
        const data = (await res.json()) as { request?: CustomerServiceRequestRow; error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Unable to send on-call request.');
        setNotice(`Received by clinic (${data.request?.bookingRef ?? ''}). Submitting online does NOT guarantee immediate attendance — please call directly for emergencies.`);
      }
      setOcNotes('');
      clearOcPhoto();
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reschedTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch(`/api/customer/appointments/${reschedTarget.id}/reschedule`, {
        method: 'POST',
        body: JSON.stringify({
          appointmentDate: reschedDate,
          appointmentTime: reschedTime,
          reason: reschedReason.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to reschedule.');
      setNotice(`Reschedule request sent for ${reschedTarget.bookingRef}. Status reset to pending clinic confirmation.`);
      setReschedTarget(null);
      setReschedReason('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reschedule failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async (appt: CustomerAppointmentRow) => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/customer/appointments/${appt.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled via customer portal' }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to cancel appointment.');
      setNotice(`Appointment ${appt.bookingRef} cancelled.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-ink-900">Appointments & On-Call Requests</h2>
          <p className="mt-1 text-sm text-ink-600">
            Book visits, request rescheduling, cancel within clinic policy (2+ hours notice for confirmed slots), or request urgent care.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => { setMode('book'); setShowForm(true); }}>
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            Request Appointment
          </Button>
          <Button type="button" variant="gold" size="sm" onClick={() => { setMode('on_call'); setShowForm(true); }}>
            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
            On-Call Help
          </Button>
        </div>
      </div>

      {/* Emergency Direct Call Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold-300 bg-gold-50 px-4 py-3 text-xs text-ink-800">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-gold-700 shrink-0" />
          <span>Urgent animal emergency? An online request does not confirm attendance—call directly.</span>
        </div>
        <div className="flex flex-wrap gap-2 font-mono font-semibold">
          <a href={BUSINESS.phones[0].href} className="rounded-md bg-forest-800 px-3 py-1.5 text-white hover:bg-forest-900">
            Call {BUSINESS.phones[0].display}
          </a>
          <a href={BUSINESS.phones[1].href} className="rounded-md border border-sage-300 bg-white px-3 py-1.5 text-forest-900 hover:bg-sage-50">
            {BUSINESS.phones[1].display}
          </a>
        </div>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{notice}</div>}

      {showForm && mode === 'book' && (
        <form onSubmit={(e) => void handleBook(e)} className="rounded-xl border border-sage-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-ink-900">Request Appointment</h3>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close"><X className="h-4 w-4 text-ink-500" /></button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="ap-animal">Animal Name / ID *</Label>
              {animals.length > 0 && (
                <Select
                  className="mb-1.5 h-8 text-xs"
                  value=""
                  onChange={(e) => {
                    const found = animals.find((a) => String(a.id) === e.target.value);
                    if (found) { setAnimalName(found.tagOrName); setAnimalSpecies(found.species); }
                  }}
                >
                  <option value="">Choose from my animals…</option>
                  {animals.map((a) => <option key={a.id} value={a.id}>{a.tagOrName} ({a.species})</option>)}
                </Select>
              )}
              <Input id="ap-animal" required value={animalName} onChange={(e) => setAnimalName(e.target.value)} placeholder="e.g. Max" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ap-species">Species *</Label>
              <Select id="ap-species" value={animalSpecies} onChange={(e) => setAnimalSpecies(e.target.value)}>
                {SPECIES_OPTIONS.map((sp) => <option key={sp} value={sp}>{sp}</option>)}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ap-service">Service *</Label>
              <Select id="ap-service" value={serviceType} onChange={(e) => setServiceType(e.target.value)}>
                {DEFAULT_SERVICE_PAGES.map((s) => <option key={s.slug} value={s.title}>{s.title}</option>)}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ap-date">Preferred Date *</Label>
              <Input id="ap-date" type="date" min={todayIso()} required value={apptDate} onChange={(e) => setApptDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ap-time">Preferred Time *</Label>
              <Select id="ap-time" value={apptTime} onChange={(e) => setApptTime(e.target.value)}>
                {APPOINTMENT_TIME_SLOTS.map((slot) => (
                  <option key={slot.value} value={slot.value} disabled={takenSlots.includes(slot.value)}>
                    {slot.label}{takenSlots.includes(slot.value) ? ' (Booked)' : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ap-loc">Location *</Label>
              <Input id="ap-loc" required value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Clinic or farm address" />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ap-desc">Description of Concern *</Label>
            <Textarea id="ap-desc" required minLength={5} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Symptoms, vaccination needed, or reason for visit…" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ap-photo">Relevant Animal Photograph (optional · JPEG, PNG, WebP, max 2 MB)</Label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={apptFileRef}
                id="ap-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => void handlePhotoUpload(e.target.files?.[0], 'appointments')}
              />
              <Button type="button" variant="outline" size="sm" disabled={uploadingApptPhoto} onClick={() => apptFileRef.current?.click()}>
                <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                {uploadingApptPhoto ? 'Uploading…' : apptPhotoUrl || apptOfflinePreview ? 'Replace Photo' : 'Attach Photo'}
              </Button>
              {(apptPhotoUrl || apptOfflinePreview) && (
                <div className="flex items-center gap-2 rounded-md border border-sage-200 bg-sage-50 p-1 pr-2">
                  <img src={apptPhotoUrl ?? apptOfflinePreview ?? ''} alt="Preview" className="h-9 w-9 rounded object-cover" />
                  <span className="text-[11px] text-forest-800">{apptPhotoUrl ? 'Attached' : 'Saved on device'}</span>
                  <button type="button" onClick={clearApptPhoto} aria-label="Remove photo" className="text-ink-500 hover:text-red-700"><X className="h-3.5 w-3.5" /></button>
                </div>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Submitting…' : !isOnline ? 'Save on This Device' : 'Submit Request'}</Button>
          </div>
        </form>
      )}

      {showForm && mode === 'on_call' && (
        <form onSubmit={(e) => void handleOnCall(e)} className="rounded-xl border border-gold-300 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-ink-900">Request On-Call Veterinary Assistance</h3>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close"><X className="h-4 w-4 text-ink-500" /></button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="oc-sc">Issue Type</Label>
              <Select id="oc-sc" value={ocScenario} onChange={(e) => setOcScenario(e.target.value)}>
                {ON_CALL_SCENARIOS.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="oc-sp">Animal Species</Label>
              <Select id="oc-sp" value={ocAnimalType} onChange={(e) => setOcAnimalType(e.target.value)}>
                {SPECIES_OPTIONS.map((sp) => <option key={sp} value={sp}>{sp}</option>)}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="oc-cnt">Number of Animals</Label>
              <Input id="oc-cnt" type="number" min="1" value={ocCount} onChange={(e) => setOcCount(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="oc-urg">Urgency</Label>
              <Select id="oc-urg" value={ocUrgency} onChange={(e) => setOcUrgency(e.target.value as typeof ocUrgency)}>
                <option value="routine">Routine</option>
                <option value="soon">Soon (24–48h)</option>
                <option value="urgent">Urgent (Same day)</option>
                <option value="emergency">Emergency</option>
              </Select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="oc-aname">Animal Name / Tag (optional)</Label>
              {animals.length > 0 && (
                <Select
                  className="mb-1.5 h-8 text-xs"
                  value=""
                  onChange={(e) => {
                    const found = animals.find((a) => String(a.id) === e.target.value);
                    if (found) { setOcAnimalName(found.tagOrName); setOcAnimalType(found.species); }
                  }}
                >
                  <option value="">Pick registered animal…</option>
                  {animals.map((a) => <option key={a.id} value={a.id}>{a.tagOrName} ({a.species})</option>)}
                </Select>
              )}
              <Input id="oc-aname" value={ocAnimalName} onChange={(e) => setOcAnimalName(e.target.value)} placeholder="e.g. Bella / Pen B" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="oc-loc">Exact Location / Landmark *</Label>
              <Input id="oc-loc" required value={ocLocation} onChange={(e) => setOcLocation(e.target.value)} placeholder="Area, road, or farm name" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="oc-contact">Preferred Contact</Label>
              <Select id="oc-contact" value={ocContactMethod} onChange={(e) => setOcContactMethod(e.target.value === 'whatsapp' ? 'whatsapp' : 'phone')}>
                <option value="phone">Phone call</option>
                <option value="whatsapp">WhatsApp</option>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="oc-notes">Emergency Description & Symptoms</Label>
            <Textarea id="oc-notes" value={ocNotes} onChange={(e) => setOcNotes(e.target.value)} placeholder="Describe symptoms, duration, and any prior treatment…" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="oc-photo">Optional Photograph (JPEG, PNG, WebP, max 2 MB)</Label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={ocFileRef}
                id="oc-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => void handlePhotoUpload(e.target.files?.[0], 'service_requests')}
              />
              <Button type="button" variant="outline" size="sm" disabled={uploadingOcPhoto} onClick={() => ocFileRef.current?.click()}>
                <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                {uploadingOcPhoto ? 'Uploading…' : ocPhotoUrl || ocOfflinePreview ? 'Replace Photo' : 'Attach Photo'}
              </Button>
              {(ocPhotoUrl || ocOfflinePreview) && (
                <div className="flex items-center gap-2 rounded-md border border-sage-200 bg-sage-50 p-1 pr-2">
                  <img src={ocPhotoUrl ?? ocOfflinePreview ?? ''} alt="Preview" className="h-9 w-9 rounded object-cover" />
                  <span className="text-[11px] text-forest-800">{ocPhotoUrl ? 'Attached' : 'Saved on device'}</span>
                  <button type="button" onClick={clearOcPhoto} aria-label="Remove photo" className="text-ink-500 hover:text-red-700"><X className="h-3.5 w-3.5" /></button>
                </div>
              )}
            </div>
          </div>
          <p className="rounded-md border border-gold-200 bg-gold-50 px-3 py-2 text-[11px] text-ink-700">
            Submitting this request does <strong>not</strong> guarantee immediate attendance. For acute emergencies, call{' '}
            <a href={BUSINESS.phones[0].href} className="font-mono font-semibold underline">{BUSINESS.phones[0].display}</a> or{' '}
            <a href={BUSINESS.phones[1].href} className="font-mono font-semibold underline">{BUSINESS.phones[1].display}</a>.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={busy}>{busy ? 'Sending…' : !isOnline ? 'Save on This Device' : 'Send On-Call Request'}</Button>
          </div>
        </form>
      )}

      {/* Pending Offline Requests */}
      {(pendingAppointments.length > 0 || pendingRequests.length > 0) && (
        <div className="space-y-2">
          {pendingAppointments.map((p) => {
            const badge = getRequestLifecycleBadge({ syncState: 'pending', isOnline, hasServerAck: false });
            return (
              <div key={p.clientMutationId} className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs flex flex-wrap items-center gap-2.5">
                <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
                <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>{badge.label}</span>
                <span>Appointment for <strong>{String(p.data['animalName'] ?? '')}</strong> on {String(p.data['appointmentDate'] ?? '')} at {String(p.data['appointmentTime'] ?? '')} — not confirmed until accepted by clinic.</span>
              </div>
            );
          })}
          {pendingRequests.map((p) => {
            const badge = getRequestLifecycleBadge({ syncState: 'pending', isOnline, hasServerAck: false });
            return (
              <div key={p.clientMutationId} className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs flex flex-wrap items-center gap-2.5">
                <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
                <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>{badge.label}</span>
                <span>{String(p.data['serviceType'] ?? 'Request')} ({String(p.data['requestKind'] ?? '').replace(/_/g, ' ')}) — not confirmed until received and accepted.</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Appointments List */}
      <section className="rounded-xl border border-sage-200 bg-white overflow-x-auto">
        <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-ink-900">Your Appointments ({appointments.length})</div>
        <table className="w-full text-left text-xs">
          <thead className="bg-sage-50 text-ink-600">
            <tr>
              <th className="px-4 py-2.5">Ref · Date</th>
              <th className="px-4 py-2.5">Animal · Service</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {appointments.length === 0 ? (
              <tr><td colSpan={4} className="px-5 py-8 text-center text-ink-500">No appointments booked yet.</td></tr>
            ) : (
              appointments.map((a) => {
                const canChange = isOnline && ['pending', 'approved', 'confirmed', 'rescheduled'].includes(a.status);
                const badge = getRequestLifecycleBadge({
                  syncState: 'synced',
                  isOnline,
                  serverStatus: a.status,
                  hasServerAck: true,
                });
                return (
                  <tr key={a.id}>
                    <td className="px-4 py-3 font-mono whitespace-nowrap">
                      {a.bookingRef}
                      <div className="text-[11px] text-ink-500">{a.appointmentDate} · {a.appointmentTime}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-start gap-2.5">
                        {a.photoUrl && (
                          <img src={a.photoUrl} alt="Attachment" className="h-9 w-9 shrink-0 rounded border border-sage-200 object-cover" />
                        )}
                        <div>
                          <div className="font-semibold text-ink-900">{a.animalName} ({a.animalSpecies})</div>
                          <div className="text-[11px] text-ink-600">{a.serviceType}</div>
                          {a.assignedToName && <div className="text-[11px] text-forest-800">Assigned: {a.assignedToName}</div>}
                          {a.declineReason && <div className="mt-1 text-[11px] text-rose-700">Reason: {a.declineReason}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                        {badge.label}
                      </span>
                      <div className="mt-0.5 text-[11px] font-medium text-ink-600">
                        {APPOINTMENT_STATUS_LABELS[a.status] ?? a.status}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canChange && (
                        <div className="inline-flex gap-1.5">
                          <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => { setReschedTarget(a); setReschedDate(a.appointmentDate); setReschedTime(a.appointmentTime); }}>
                            Reschedule
                          </Button>
                          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-[11px] text-red-700 hover:bg-red-50" onClick={() => void handleCancel(a)}>
                            Cancel
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      {/* On-call & Enquiries History */}
      {requests.length > 0 && (
        <section className="rounded-xl border border-sage-200 bg-white overflow-x-auto">
          <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-ink-900">On-Call & Shop Requests ({requests.length})</div>
          <table className="w-full text-left text-xs">
            <tbody className="divide-y divide-sage-100">
              {requests.map((r) => {
                const badge = getRequestLifecycleBadge({
                  syncState: 'synced',
                  isOnline,
                  serverStatus: r.status,
                  hasServerAck: true,
                });
                const statusLabel =
                  SERVICE_REQUEST_STATUS_LABELS[r.status as keyof typeof SERVICE_REQUEST_STATUS_LABELS] ?? r.status;
                return (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono text-ink-700 whitespace-nowrap">{r.bookingRef || `REQ-${r.id}`}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-start gap-2.5">
                        {r.photoUrl && (
                          <img src={r.photoUrl} alt="Attachment" className="h-8 w-8 shrink-0 rounded border border-sage-200 object-cover" />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-ink-900">{r.serviceType}</span>
                            {r.requestKind === 'on_call' && (
                              <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getUrgencyBadgeClass(r.urgency)}`}>
                                {formatUrgencyLabel(r.urgency)}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-ink-500">
                            {r.animalName ? `${r.animalName} · ` : ''}
                            {r.animalType} · {r.preferredContactMethod === 'whatsapp' ? 'WhatsApp' : 'Phone'}
                          </div>
                          {r.assignedToName && <div className="text-[11px] text-forest-800">Assigned: {r.assignedToName}</div>}
                          {r.declineReason && <div className="text-[11px] text-rose-700">Reason: {r.declineReason}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                        {badge.label}
                      </span>
                      <div className="mt-0.5 text-[11px] text-ink-500">{statusLabel}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {reschedTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void handleReschedule(e)} className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-lg font-bold text-ink-900">Request Reschedule · {reschedTarget.bookingRef}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="rs-date">New Date</Label>
                <Input id="rs-date" type="date" min={todayIso()} required value={reschedDate} onChange={(e) => setReschedDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rs-time">New Time</Label>
                <Select id="rs-time" value={reschedTime} onChange={(e) => setReschedTime(e.target.value)}>
                  {APPOINTMENT_TIME_SLOTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rs-reason">Reason (optional)</Label>
              <Input id="rs-reason" value={reschedReason} onChange={(e) => setReschedReason(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReschedTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send Request'}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 3. VETERINARY SHOP (Browse, Details, Availability Enquiries)
// ============================================================
export function CustomerShopView({
  profile,
  isOnline,
  onEnquirySubmitted,
}: {
  profile: CustomerProfileInfo;
  isOnline: boolean;
  onEnquirySubmitted: () => Promise<void>;
}) {
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<PublicProduct | null>(null);
  const [qty, setQty] = useState('1');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/public/catalog');
      if (res.ok) {
        const d = (await res.json()) as { products: PublicProduct[] };
        setProducts(d.products ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (category !== 'all' && p.category !== category) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
    });
  }, [products, category, search]);

  const submitEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const clientMutationId = createMutationId();
    const payload = {
      requestKind: 'product_enquiry' as const,
      location: profile.location || 'Shop pickup / Entebbe',
      animalType: 'Shop Enquiry',
      animalCount: Math.max(1, Number(qty) || 1),
      serviceType: `Product Availability: ${selected.name}`,
      urgency: 'routine' as const,
      preferredContactMethod: 'phone' as const,
      notes: notes.trim() || `Enquiry for ${qty} × ${selected.name} (${selected.unit}).`,
    };
    try {
      if (!isOnline) {
        await queueOfflineMutation('service_requests', 'create', { ...payload, customerScoped: true }, clientMutationId);
        setMessage('Enquiry saved locally — NOT confirmed until synced with the shop.');
      } else {
        const res = await authFetch('/api/customer/service-requests', {
          method: 'POST',
          body: JSON.stringify({ ...payload, clientMutationId }),
        });
        const data = (await res.json()) as { request?: CustomerServiceRequestRow; error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Unable to submit enquiry.');
        setMessage(`Availability enquiry sent (${data.request?.bookingRef ?? ''}). Our shop team will confirm availability.`);
      }
      setSelected(null);
      setNotes('');
      setQty('1');
      await onEnquirySubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send enquiry.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-ink-900">Veterinary Shop</h2>
          <p className="mt-1 text-sm text-ink-600">
            Browse available medicines, feeds, vaccines, and equipment. Submit enquiries for availability or pricing.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={BUSINESS.phones[0].href} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-sage-200 bg-white px-3 text-xs font-medium text-forest-900 hover:bg-sage-50">
            <Phone className="h-3.5 w-3.5" aria-hidden="true" />
            Call Shop
          </a>
          <a href={BUSINESS.phones[0].whatsappHref} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-forest-800 px-3 text-xs font-medium text-white hover:bg-forest-900">
            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
            WhatsApp Shop
          </a>
        </div>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {message && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{message}</div>}

      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products…" className="pl-9" />
        </div>
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-56">
          {FULL_SHOP_CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </Select>
      </div>

      {loading ? (
        <div className="rounded-xl border border-sage-200 bg-white p-10 text-center text-xs text-ink-500">Loading shop catalogue…</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-sage-200 bg-white p-10 text-center text-xs text-ink-500">
          <PackageSearch className="mx-auto h-7 w-7 text-sage-400 mb-2" />
          No matching products currently listed. Contact our shop directly for stock checks.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => (
            <article key={p.id} className="flex flex-col rounded-xl border border-sage-200 bg-white overflow-hidden">
              {p.imageUrl ? (
                <img src={p.imageUrl} alt={p.name} className="h-36 w-full object-cover border-b border-sage-100" />
              ) : (
                <div className="flex h-28 items-center justify-center bg-sage-50 text-sage-400 border-b border-sage-100">
                  <ShoppingBag className="h-8 w-8" />
                </div>
              )}
              <div className="flex-1 p-4 space-y-1.5">
                <p className="text-[11px] uppercase tracking-wider text-forest-800 font-semibold">{p.category.replace(/_/g, ' ')}</p>
                <h3 className="font-display text-sm font-bold text-ink-900">{p.name}</h3>
                <p className="text-xs text-ink-600 line-clamp-2">{p.description || 'Quality veterinary supply.'}</p>
                <div className="pt-1 flex items-center justify-between text-xs">
                  <span className="font-mono font-bold text-ink-900">
                    {p.priceApproved && p.sellPriceUgx ? formatUgx(p.sellPriceUgx) : 'Enquire for price'}
                  </span>
                  <span className={p.stockQty > 0 ? 'text-forest-800 font-medium' : 'text-gold-700'}>
                    {p.stockQty > 0 ? 'Available' : 'Check availability'}
                  </span>
                </div>
                {p.requiresPrescription && (
                  <p className="text-[10px] text-gold-800 font-medium">Veterinary prescription authorisation required</p>
                )}
              </div>
              <div className="border-t border-sage-100 p-3">
                <Button type="button" size="sm" className="w-full h-8 text-xs" onClick={() => { setSelected(p); setQty('1'); setNotes(''); }}>
                  Enquire Availability
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void submitEnquiry(e)} className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-ink-900">{selected.name}</h3>
                <p className="text-xs text-ink-500">Unit: {selected.unit} · {selected.stockQty > 0 ? 'Currently in stock' : 'Availability confirmation needed'}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} aria-label="Close"><X className="h-4 w-4 text-ink-500" /></button>
            </div>
            {selected.description && <p className="text-xs text-ink-700">{selected.description}</p>}
            <div className="space-y-1">
              <Label htmlFor="enq-qty">Quantity Needed</Label>
              <Input id="enq-qty" type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="enq-notes">Question or Notes</Label>
              <Textarea id="enq-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ask about availability, pickup, or species suitability…" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setSelected(null)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Sending…' : !isOnline ? 'Save Locally' : 'Submit Enquiry'}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 4. FINANCE (Read-Only Invoices, Receipts, Payments, Balances)
// ============================================================
export function CustomerFinanceView({
  customer,
  invoices,
  payments,
  summary,
}: {
  customer: CustomerProfileInfo;
  invoices: CustomerInvoiceRow[];
  payments: CustomerPaymentRow[];
  summary: {
    totalInvoicedUgx: number;
    totalPaidUgx: number;
    outstandingBalanceUgx: number;
    pendingVerificationUgx?: number;
  };
}) {
  const [printInv, setPrintInv] = useState<CustomerInvoiceRow | null>(null);
  const [printPay, setPrintPay] = useState<CustomerPaymentRow | null>(null);
  const [tab, setTab] = useState<'invoices' | 'payments'>('invoices');
  const pendingAmt = summary.pendingVerificationUgx ?? 0;

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <h2 className="font-display text-xl font-bold text-ink-900">Invoices, Receipts & Payments</h2>
        <p className="mt-1 text-sm text-ink-600">Review your clinic invoices, verified receipts, and outstanding balance.</p>
      </div>

      <div className={`grid gap-4 print:hidden ${pendingAmt > 0 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
        <div className="rounded-xl border border-sage-200 bg-white p-5">
          <p className="text-xs text-ink-500">Total Invoiced</p>
          <p className="mt-1 font-mono text-xl font-bold text-ink-900 tabular-nums">{formatUgx(summary.totalInvoicedUgx)}</p>
        </div>
        <div className="rounded-xl border border-sage-200 bg-white p-5">
          <p className="text-xs text-ink-500">Verified Payments</p>
          <p className="mt-1 font-mono text-xl font-bold text-forest-800 tabular-nums">{formatUgx(summary.totalPaidUgx)}</p>
        </div>
        <div className="rounded-xl border border-sage-200 bg-white p-5">
          <p className="text-xs text-ink-500">Outstanding Balance</p>
          <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${summary.outstandingBalanceUgx > 0 ? 'text-gold-700' : 'text-forest-800'}`}>
            {formatUgx(summary.outstandingBalanceUgx)}
          </p>
        </div>
        {pendingAmt > 0 && (
          <div className="rounded-xl border border-gold-200 bg-gold-50/60 p-5">
            <p className="text-xs text-gold-800">Pending Verification</p>
            <p className="mt-1 font-mono text-xl font-bold text-gold-800 tabular-nums">{formatUgx(pendingAmt)}</p>
            <p className="mt-1 text-[11px] text-ink-600">Awaiting provider or staff confirmation</p>
          </div>
        )}
      </div>

      <div className="flex gap-1 border-b border-sage-200 print:hidden">
        <button type="button" onClick={() => setTab('invoices')} className={`border-b-2 px-4 py-2 text-xs font-semibold ${tab === 'invoices' ? 'border-forest-800 text-forest-900' : 'border-transparent text-ink-500'}`}>
          Invoices ({invoices.length})
        </button>
        <button type="button" onClick={() => setTab('payments')} className={`border-b-2 px-4 py-2 text-xs font-semibold ${tab === 'payments' ? 'border-forest-800 text-forest-900' : 'border-transparent text-ink-500'}`}>
          Payment History ({payments.length})
        </button>
      </div>

      {tab === 'invoices' && (
        <section className="rounded-xl border border-sage-200 bg-white overflow-x-auto print:hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-sage-50 text-ink-600">
              <tr>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Paid</th>
                <th className="px-4 py-3 text-right">Balance</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Document</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {invoices.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-ink-500">No invoices on your account yet.</td></tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-3 font-mono font-medium">{inv.invoiceNumber}</td>
                    <td className="px-4 py-3 font-mono text-ink-600">{inv.issueDate}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatUgx(inv.totalUgx)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-forest-800">{formatUgx(inv.amountPaidUgx)}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-gold-700">{formatUgx(inv.outstandingUgx)}</td>
                    <td className="px-4 py-3 capitalize font-medium">{inv.isReversed ? 'Void / Reversed' : inv.status}</td>
                    <td className="px-4 py-3 text-right">
                      <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => setPrintInv(inv)}>
                        <Printer className="h-3 w-3" aria-hidden="true" />
                        View
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'payments' && (
        <section className="rounded-xl border border-sage-200 bg-white overflow-x-auto print:hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-sage-50 text-ink-600">
              <tr>
                <th className="px-4 py-3">Receipt #</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Method · Ref</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {payments.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-ink-500">No payments recorded yet.</td></tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-mono font-medium">{p.paymentNumber}</td>
                    <td className="px-4 py-3 font-mono text-ink-600">{p.paymentDate}</td>
                    <td className="px-4 py-3 font-mono">{p.invoiceNumber || '—'}</td>
                    <td className="px-4 py-3">{METHOD_LABELS[p.paymentMethod] ?? p.paymentMethod}{p.reference ? ` · ${p.reference}` : ''}</td>
                    <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${Number(p.amountUgx) < 0 ? 'text-red-700' : 'text-ink-900'}`}>
                      {formatUgx(Number(p.amountUgx))}
                    </td>
                    <td className="px-4 py-3 font-medium">
                      {p.isReversal ? (
                        <span className="text-red-700">Reversal</span>
                      ) : p.verificationStatus === 'verified' ? (
                        <span className="text-forest-800 inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          Verified
                        </span>
                      ) : p.verificationStatus === 'rejected' ? (
                        <span className="text-red-700">Rejected</span>
                      ) : (
                        <span className="text-gold-700">Pending Verification</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => setPrintPay(p)}>
                        <Printer className="h-3 w-3" aria-hidden="true" />
                        View
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {printInv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 overflow-y-auto print:static print:bg-white print:p-0">
          <div className="w-full max-w-2xl rounded-xl border border-sage-200 bg-white p-8 shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
            <div className="flex justify-between items-center border-b border-sage-200 pb-4 mb-5 print:hidden">
              <span className="text-xs font-semibold text-ink-600 inline-flex items-center gap-1.5"><Receipt className="h-4 w-4" /> Invoice</span>
              <div className="flex gap-2">
                <Button type="button" size="sm" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" />Print</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setPrintInv(null)}>Close</Button>
              </div>
            </div>
            <div className="flex justify-between items-start border-b border-sage-200 pb-4">
              <div className="flex gap-3">
                <img src="/icon.svg" alt={BUSINESS.name} className="h-11 w-11 rounded border border-sage-200 p-1" />
                <div>
                  <h3 className="font-display text-lg font-bold text-forest-900">{BUSINESS.name}</h3>
                  <p className="text-xs text-ink-600">{BUSINESS.location}</p>
                  <p className="text-xs font-mono text-ink-600">{BUSINESS.phones[0].display} · {BUSINESS.phones[1].display}</p>
                </div>
              </div>
              <div className="text-right text-xs">
                <p className="font-mono text-base font-bold">{printInv.invoiceNumber}</p>
                <p className="text-ink-500">Issued: {printInv.issueDate}</p>
                <p className="capitalize font-semibold text-forest-800">{printInv.isReversed ? 'Reversed / Void' : printInv.status}</p>
              </div>
            </div>
            <div className="py-4 text-xs">
              <p className="text-[10px] uppercase text-ink-400 font-semibold">Client</p>
              <p className="font-semibold text-ink-900">{customer.fullName}</p>
              <p className="font-mono text-ink-600">{customer.phone}</p>
            </div>
            <table className="w-full text-left text-xs border-t border-sage-200">
              <thead><tr className="border-b border-sage-200 text-ink-500"><th className="py-2">Item</th><th className="py-2 text-right">Qty</th><th className="py-2 text-right">Total</th></tr></thead>
              <tbody className="divide-y divide-sage-100">
                {printInv.items.map((it) => (
                  <tr key={it.id}><td className="py-2">{it.description}</td><td className="py-2 text-right font-mono">{it.quantity}</td><td className="py-2 text-right font-mono">{formatUgx(it.lineTotalUgx)}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 ml-auto max-w-xs space-y-1 text-xs border-t border-sage-200 pt-3">
              <div className="flex justify-between"><span>Subtotal</span><span className="font-mono">{formatUgx(printInv.subtotalUgx)}</span></div>
              <div className="flex justify-between"><span>Discount</span><span className="font-mono">-{formatUgx(printInv.discountUgx)}</span></div>
              <div className="flex justify-between"><span>Tax ({printInv.taxRatePct}%)</span><span className="font-mono">{formatUgx(printInv.taxUgx)}</span></div>
              <div className="flex justify-between font-bold text-sm border-t border-sage-200 pt-1"><span>Total</span><span className="font-mono">{formatUgx(printInv.totalUgx)}</span></div>
              <div className="flex justify-between text-forest-800"><span>Verified Paid</span><span className="font-mono">{formatUgx(printInv.amountPaidUgx)}</span></div>
              <div className="flex justify-between text-gold-700 font-semibold"><span>Balance Due</span><span className="font-mono">{formatUgx(printInv.outstandingUgx)}</span></div>
            </div>
          </div>
        </div>
      )}

      {printPay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 overflow-y-auto print:static print:bg-white print:p-0">
          <div className="w-full max-w-lg rounded-xl border border-sage-200 bg-white p-8 shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
            <div className="flex justify-between items-center border-b border-sage-200 pb-4 mb-5 print:hidden">
              <span className="text-xs font-semibold text-ink-600 inline-flex items-center gap-1.5"><Receipt className="h-4 w-4" /> Payment Document</span>
              <div className="flex gap-2">
                <Button type="button" size="sm" onClick={() => window.print()}><Printer className="h-3.5 w-3.5" />Print</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setPrintPay(null)}>Close</Button>
              </div>
            </div>
            <div className="flex justify-between items-start border-b border-sage-200 pb-4">
              <div className="flex gap-3">
                <img src="/icon.svg" alt={BUSINESS.name} className="h-10 w-10 rounded border border-sage-200 p-1" />
                <div>
                  <h3 className="font-display text-base font-bold text-forest-900">{BUSINESS.name}</h3>
                  <p className="text-xs text-ink-600">{BUSINESS.location}</p>
                  <p className="text-xs font-mono text-ink-600">{BUSINESS.phones[0].display}</p>
                </div>
              </div>
              <div className="text-right text-xs">
                <p className="font-mono font-bold text-ink-900">{printPay.paymentNumber}</p>
                <p className="text-ink-500">{printPay.paymentDate}</p>
              </div>
            </div>

            <div className="mt-4 rounded-md border px-3 py-2 text-xs font-semibold border-sage-200 bg-sage-50">
              {printPay.isReversal
                ? <span className="text-red-700">Payment Reversal Note</span>
                : printPay.verificationStatus === 'verified'
                  ? <span className="text-forest-800">Official Payment Receipt</span>
                  : printPay.verificationStatus === 'rejected'
                    ? <span className="text-red-700">Rejected Payment Record</span>
                    : <span className="text-gold-800">Pending Verification — Not Yet Official Receipt</span>}
            </div>

            <dl className="mt-4 space-y-2 text-xs">
              <div className="flex justify-between"><dt className="text-ink-500">Customer</dt><dd className="font-medium text-ink-900">{customer.fullName}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-500">Invoice</dt><dd className="font-mono">{printPay.invoiceNumber || 'Account Credit'}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-500">Method</dt><dd>{METHOD_LABELS[printPay.paymentMethod] ?? printPay.paymentMethod}</dd></div>
              <div className="flex justify-between"><dt className="text-ink-500">Reference</dt><dd className="font-mono">{printPay.reference || '—'}</dd></div>
              <div className="flex justify-between border-t border-sage-200 pt-2 text-sm font-bold">
                <dt>Amount</dt>
                <dd className={`font-mono ${Number(printPay.amountUgx) < 0 ? 'text-red-700' : 'text-forest-900'}`}>
                  {formatUgx(Number(printPay.amountUgx))}
                </dd>
              </div>
            </dl>
            {printPay.verificationStatus === 'unverified' && !printPay.isReversal && (
              <p className="mt-4 text-[11px] text-ink-600">
                This electronic payment has been recorded and is awaiting verification by the payment provider or authorised clinic staff before reducing your invoice balance.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
