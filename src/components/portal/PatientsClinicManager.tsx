/**
 * @fileoverview Animal Patient Registry manager (`PatientsClinicManager`).
 * Supports searching/filtering pets, livestock, and flocks, registering patients
 * (with offline queue support via `queueOfflineMutation`), adding custom species,
 * generating QR codes, and opening individual `AnimalProfileView` records.
 */
import { Overlay } from '@/src/components/ui/overlay.tsx';
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { AlertTriangle, Plus, Printer, QrCode, Search, X } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import type {
  AnimalPatientRow,
  CustomerOptionRow,
  FarmOptionRow,
  SpeciesConfigRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { AnimalProfileView } from './AnimalProfileView.tsx';

interface PatientsClinicManagerProps {
  isOnline: boolean;
  canManage: boolean;
  onOpenConsultations?: (animalId: number) => void;
  initialAnimalId?: number | null;
  onInitialAnimalConsumed?: () => void;
}

/** Rows shown at once. Search reaches every animal. */
const LIST_LIMIT = 200;

export function PatientsClinicManager({
  isOnline,
  canManage,
  onOpenConsultations,
  initialAnimalId,
  onInitialAnimalConsumed,
}: PatientsClinicManagerProps) {
  const [patients, setPatients] = useState<AnimalPatientRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOptionRow[]>([]);
  const [farms, setFarms] = useState<FarmOptionRow[]>([]);
  const [speciesList, setSpeciesList] = useState<SpeciesConfigRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [speciesFilter, setSpeciesFilter] = useState('all');
  const [selectedAnimalId, setSelectedAnimalId] = useState<number | null>(null);
  const [showRegister, setShowRegister] = useState(false);
  const [qrModalAnimal, setQrModalAnimal] = useState<AnimalPatientRow | null>(null);
  const [qrModalUrl, setQrModalUrl] = useState('');
  const [qrLookupInput, setQrLookupInput] = useState('');
  const [qrLookupBusy, setQrLookupBusy] = useState(false);

  // Custom species adder
  const [newSpeciesName, setNewSpeciesName] = useState('');

  // Registration form fields (all 14 required fields)
  const [tagOrName, setTagOrName] = useState('');
  const [species, setSpecies] = useState('Dog');
  const [breed, setBreed] = useState('');
  const [sex, setSex] = useState('unknown');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [estimatedAge, setEstimatedAge] = useState('');
  const [colorOrMarkings, setColorOrMarkings] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [identificationMarks, setIdentificationMarks] = useState('');
  const [microchipOrTag, setMicrochipOrTag] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [farmId, setFarmId] = useState('');
  const [registrationDate, setRegistrationDate] = useState(clinicToday());
  const [isGroupOrFlock, setIsGroupOrFlock] = useState(false);
  const [headCount, setHeadCount] = useState('1');
  const [allergies, setAllergies] = useState('');
  const [medicalWarnings, setMedicalWarnings] = useState('');
  const [medicalHistorySummary, setMedicalHistorySummary] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const loadOffline = useCallback(async () => {
    const [cachedAnimals, cachedCusts, cachedFarms] = await Promise.all([
      offlineDb.animals.toArray(),
      offlineDb.customers.toArray(),
      offlineDb.farms.toArray(),
    ]);
    const custMap = new Map(
      cachedCusts
        .filter((c) => Boolean(c.serverId))
        .map((c) => [c.serverId as number, String((c.data as Record<string, unknown>)['fullName'] ?? 'Client')]),
    );
    const farmMap = new Map(
      cachedFarms
        .filter((f) => Boolean(f.serverId))
        .map((f) => [f.serverId as number, String((f.data as Record<string, unknown>)['farmName'] ?? 'Farm')]),
    );
    const q = search.trim().toLowerCase();
    const mappedAnimals = cachedAnimals
      .map((a, idx) => {
        const d = a.data as Record<string, unknown>;
        const cid = Number(d['customerId'] ?? 0);
        const fid = d['farmId'] ? Number(d['farmId']) : null;
        return {
          ...(d as Record<string, unknown>),
          id: a.serverId ?? -(idx + 1),
          animalCode: String(d['animalCode'] ?? (a.syncState !== 'synced' ? `PENDING-${a.clientMutationId.slice(0, 6).toUpperCase()}` : `HVS-${a.serverId ?? idx + 1}`)),
          tagOrName: String(d['tagOrName'] ?? 'Patient'),
          species: String(d['species'] ?? 'Dog'),
          breed: d['breed'] ? String(d['breed']) : null,
          sex: String(d['sex'] ?? 'unknown'),
          status: String(d['status'] ?? 'active'),
          customerId: cid,
          customerName: custMap.get(cid) ?? (a.syncState !== 'synced' ? 'Queued offline' : 'Cached owner'),
          farmId: fid,
          farmName: fid ? (farmMap.get(fid) ?? null) : null,
        } as unknown as AnimalPatientRow;
      })
      .filter((row) => {
        if (speciesFilter !== 'all' && row.species !== speciesFilter) return false;
        if (q) {
          const hay = `${row.tagOrName} ${row.animalCode ?? ''} ${row.species} ${row.breed ?? ''} ${row.customerName ?? ''}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      });
    setPatients(mappedAnimals);
    setCustomers(
      cachedCusts
        .filter((c) => Boolean(c.serverId))
        .map((c) => {
          const d = c.data as Record<string, unknown>;
          return {
            id: c.serverId as number,
            fullName: String(d['fullName'] ?? ''),
            phone: String(d['phone'] ?? ''),
          } as CustomerOptionRow;
        }),
    );
    setFarms(
      cachedFarms
        .filter((f) => Boolean(f.serverId))
        .map((f) => {
          const d = f.data as Record<string, unknown>;
          return {
            id: f.serverId as number,
            customerId: Number(d['customerId'] ?? 0),
            farmName: String(d['farmName'] ?? ''),
            location: String(d['location'] ?? ''),
          } as unknown as FarmOptionRow;
        }),
    );
  }, [search, speciesFilter]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      try {
        await loadOffline();
      } catch {
        setError('Unable to read cached patient records offline.');
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const qs = new URLSearchParams({ limit: String(LIST_LIMIT) });
      if (search.trim()) qs.set('q', search.trim());
      if (speciesFilter !== 'all') qs.set('species', speciesFilter);
      const [patRes, optRes] = await Promise.all([
        authFetch(`/api/clinic/patients?${qs.toString()}`),
        authFetch('/api/clinic/options'),
      ]);
      if (patRes.ok) {
        const d = (await patRes.json()) as { patients: AnimalPatientRow[] };
        setPatients(d.patients ?? []);
      }
      if (optRes.ok) {
        const o = (await optRes.json()) as {
          customers: CustomerOptionRow[];
          farms: FarmOptionRow[];
          species: SpeciesConfigRow[];
        };
        setCustomers(o.customers ?? []);
        setFarms(o.farms ?? []);
        setSpeciesList(o.species ?? []);
      }
    } catch (err) {
      await loadOffline().catch(() => undefined);
      setError(err instanceof Error ? err.message : 'Unable to load animal patients.');
    } finally {
      setLoading(false);
    }
  }, [isOnline, loadOffline, search, speciesFilter]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadData(), 200);
    return () => window.clearTimeout(t);
  }, [loadData]);

  useEffect(() => {
    if (initialAnimalId && initialAnimalId > 0) {
      setSelectedAnimalId(initialAnimalId);
      onInitialAnimalConsumed?.();
    }
  }, [initialAnimalId, onInitialAnimalConsumed]);

  const openQrModal = async (animal: AnimalPatientRow) => {
    setQrModalAnimal(animal);
    const code = animal.animalCode || `HVS-${animal.id}`;
    const url = await QRCode.toDataURL(`HVS:${code}|${animal.tagOrName}|${animal.species}`, {
      width: 240,
      margin: 2,
      color: { dark: '#1B4332', light: '#FFFFFF' },
    }).catch(() => '');
    setQrModalUrl(url);
  };

  const handleQrLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = qrLookupInput.trim();
    if (!raw) return;
    setError(null);
    setNotice(null);
    setQrLookupBusy(true);
    try {
      const stripped = raw.replace(/^HVS:/i, '').split('|')[0].trim().toLowerCase();
      if (!isOnline) {
        const cached = await offlineDb.animals.toArray();
        const hit = cached.find((a) => {
          const d = a.data as Record<string, unknown>;
          return (
            String(d['animalCode'] ?? '').toLowerCase() === stripped ||
            String(d['microchipOrTag'] ?? '').toLowerCase() === stripped ||
            String(d['tagOrName'] ?? '').toLowerCase() === stripped ||
            String(a.serverId ?? '') === stripped
          );
        });
        if (!hit || !hit.serverId) {
          setError(`No cached animal found matching "${raw}".`);
          return;
        }
        setSelectedAnimalId(hit.serverId);
        setQrLookupInput('');
        return;
      }
      const res = await authFetch(`/api/clinic/patients/lookup-code?code=${encodeURIComponent(raw)}`);
      const d = (await res.json().catch(() => ({}))) as { animal?: AnimalPatientRow; error?: string };
      if (!res.ok || !d.animal) {
        setError(d.error || `No animal found matching "${raw}".`);
        return;
      }
      setSelectedAnimalId(d.animal.id);
      setQrLookupInput('');
    } catch {
      setError('Unable to look up patient ID or QR code.');
    } finally {
      setQrLookupBusy(false);
    }
  };

  const handlePhotoUpload = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      setError('Patient photograph must be 2 MB or smaller.');
      return;
    }
    setUploadingPhoto(true);
    setError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Read failed'));
        reader.readAsDataURL(file);
      });
      const res = await authFetch('/api/clinic/uploads', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, purpose: 'patient' }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error || 'Upload failed.');
      setPhotoUrl(data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photograph upload failed.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleAddSpecies = async () => {
    const name = newSpeciesName.trim();
    if (name.length < 2) return;
    setError(null);
    const res = await authFetch('/api/clinic/species', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    if (res.ok) {
      setSpecies(name);
      setNewSpeciesName('');
      setNotice(`Added species "${name}".`);
      await loadData();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Could not add species.');
    }
  };

  const resetForm = () => {
    setTagOrName('');
    setBreed('');
    setSex('unknown');
    setDateOfBirth('');
    setEstimatedAge('');
    setColorOrMarkings('');
    setWeightKg('');
    setIdentificationMarks('');
    setMicrochipOrTag('');
    setPhotoUrl('');
    setFarmId('');
    setIsGroupOrFlock(false);
    setHeadCount('1');
    setAllergies('');
    setMedicalWarnings('');
    setMedicalHistorySummary('');
    setNotes('');
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId) {
      setError('Please select an owner first (register the customer in Customers if needed).');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);

    const payload = {
      customerId: Number(customerId),
      farmId: farmId ? Number(farmId) : null,
      tagOrName: tagOrName.trim(),
      species,
      breed: breed.trim() || null,
      sex,
      dateOfBirth: dateOfBirth || null,
      estimatedAge: estimatedAge.trim() || null,
      weightKg: weightKg ? Number(weightKg) : null,
      colorOrMarkings: colorOrMarkings.trim() || null,
      identificationMarks: identificationMarks.trim() || null,
      microchipOrTag: microchipOrTag.trim() || null,
      photoUrl: photoUrl || null,
      registrationDate,
      isGroupOrFlock,
      headCount: isGroupOrFlock ? Math.max(1, Number(headCount) || 1) : 1,
      allergies: allergies.trim() || null,
      medicalWarnings: medicalWarnings.trim() || null,
      medicalHistorySummary: medicalHistorySummary.trim() || null,
      notes: notes.trim() || null,
    };

    try {
      if (!isOnline) {
        await queueOfflineMutation('animals', 'create', payload);
        setNotice('Saved offline on this device. Patient will sync automatically when reconnected.');
        resetForm();
        setShowRegister(false);
        return;
      }

      const res = await authFetch('/api/clinic/patients', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { patient?: AnimalPatientRow; error?: string };
      if (!res.ok) throw new Error(data.error || 'Unable to register patient.');
      setNotice(
        `Registered ${data.patient?.tagOrName ?? tagOrName} with ID ${data.patient?.animalCode ?? ''}.`,
      );
      resetForm();
      setShowRegister(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register patient.');
    } finally {
      setSaving(false);
    }
  };

  if (selectedAnimalId !== null) {
    return (
      <AnimalProfileView
        animalId={selectedAnimalId}
        canManagePatients={canManage}
        onBack={() => {
          setSelectedAnimalId(null);
          void loadData();
        }}
        onOpenConsultations={onOpenConsultations}
      />
    );
  }

  const ownerFarms = customerId
    ? farms.filter((f) => f.customerId === Number(customerId))
    : farms;

  const speciesOptions =
    speciesList.length > 0
      ? speciesList.map((s) => s.name)
      : ['Dog', 'Cat', 'Cattle', 'Goat', 'Sheep', 'Pig', 'Poultry', 'Horse', 'Rabbit', 'Other'];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Animals
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Pets, livestock and flocks, each with its own ID and QR code.
          </p>
        </div>
        {canManage && (
          <Button type="button" onClick={() => setShowRegister((v) => !v)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {showRegister ? 'Close Form' : 'Register animal'}
          </Button>
        )}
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

      {showRegister && canManage && (
        <form
          onSubmit={(e) => void handleRegister(e)}
          className="rounded-lg border border-sage-200 bg-white p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-sage-100 pb-3">
            <h2 className="font-display text-lg font-bold text-ink-900">New Animal Registration</h2>
            <span className="text-xs text-ink-500">Unique Animal ID &amp; QR code generated automatically</span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="pat-owner">Owner *</Label>
              <Select id="pat-owner" value={customerId} onChange={(e) => { setCustomerId(e.target.value); setFarmId(''); }} required>
                <option value="">Select customer…</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.fullName} ({c.phone})</option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-farm">Farm (optional)</Label>
              <Select id="pat-farm" value={farmId} onChange={(e) => setFarmId(e.target.value)}>
                <option value="">No farm / Companion animal</option>
                {ownerFarms.map((f) => (
                  <option key={f.id} value={f.id}>{f.farmName} ({f.location})</option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-name">Animal Name / Tag *</Label>
              <Input id="pat-name" value={tagOrName} onChange={(e) => setTagOrName(e.target.value)} required placeholder="e.g. Bella or Tag #04" />
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-species">Species *</Label>
              <Select id="pat-species" value={species} onChange={(e) => setSpecies(e.target.value)}>
                {speciesOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-new-species">Add Custom Species</Label>
              <div className="flex gap-2">
                <Input
                  id="pat-new-species"
                  value={newSpeciesName}
                  onChange={(e) => setNewSpeciesName(e.target.value)}
                  placeholder="e.g. Duck, Turkey"
                />
                <Button type="button" variant="outline" size="sm" onClick={() => void handleAddSpecies()}>
                  Add
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-breed">Breed</Label>
              <Input id="pat-breed" value={breed} onChange={(e) => setBreed(e.target.value)} placeholder="e.g. Friesian, Boer" />
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-sex">Sex</Label>
              <Select id="pat-sex" value={sex} onChange={(e) => setSex(e.target.value)}>
                <option value="unknown">Unknown</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="castrated_male">Castrated Male</option>
                <option value="spayed_female">Spayed Female</option>
                <option value="mixed">Mixed (Flock/Herd)</option>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-dob">Date of Birth</Label>
              <Input id="pat-dob" type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} />
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-age">Or Estimated Age</Label>
              <Input id="pat-age" value={estimatedAge} onChange={(e) => setEstimatedAge(e.target.value)} placeholder="e.g. 2 years 4 months" />
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-color">Colour</Label>
              <Input id="pat-color" value={colorOrMarkings} onChange={(e) => setColorOrMarkings(e.target.value)} placeholder="e.g. Black and white" />
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-weight">Weight (kg)</Label>
              <Input id="pat-weight" type="number" step="0.01" min="0" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} placeholder="e.g. 18.5" />
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-chip">Microchip or Ear Tag #</Label>
              <Input id="pat-chip" value={microchipOrTag} onChange={(e) => setMicrochipOrTag(e.target.value)} placeholder="Optional ID number" />
            </div>

            <div className="space-y-1">
              <Label htmlFor="pat-regdate">Registration Date</Label>
              <Input id="pat-regdate" type="date" value={registrationDate} onChange={(e) => setRegistrationDate(e.target.value)} />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="pat-marks">Identification Marks</Label>
              <Input id="pat-marks" value={identificationMarks} onChange={(e) => setIdentificationMarks(e.target.value)} placeholder="Scars, patches, horn shape, notch" />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="pat-photo">Photograph (JPEG/PNG/WebP, max 2 MB)</Label>
              <input
                id="pat-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handlePhotoUpload(f);
                }}
                className="mt-1 block w-full text-xs text-ink-600"
              />
              {uploadingPhoto && <p className="text-xs text-forest-800">Uploading photo…</p>}
              {photoUrl && <p className="text-xs text-forest-800">Uploaded: {photoUrl}</p>}
            </div>

            <div className="flex items-center gap-3 pt-5">
              <input
                id="pat-flock"
                type="checkbox"
                checked={isGroupOrFlock}
                onChange={(e) => setIsGroupOrFlock(e.target.checked)}
                className="h-4 w-4 rounded border-sage-300 text-forest-800"
              />
              <Label htmlFor="pat-flock">Group / Flock</Label>
              {isGroupOrFlock && (
                <Input
                  type="number"
                  min="1"
                  className="w-24"
                  value={headCount}
                  onChange={(e) => setHeadCount(e.target.value)}
                  aria-label="Head count"
                />
              )}
            </div>

            <div className="space-y-1 sm:col-span-2 lg:col-span-1">
              <Label htmlFor="pat-allergies">Known Allergies</Label>
              <Input
                id="pat-allergies"
                value={allergies}
                onChange={(e) => setAllergies(e.target.value)}
                placeholder="e.g. Penicillin, sulfonamides, none known"
              />
            </div>

            <div className="space-y-1 sm:col-span-2 lg:col-span-2">
              <Label htmlFor="pat-warnings">Important Medical Warnings</Label>
              <Input
                id="pat-warnings"
                value={medicalWarnings}
                onChange={(e) => setMedicalWarnings(e.target.value)}
                placeholder="e.g. Pregnant, aggressive, diabetic, withdrawal restriction"
              />
            </div>

            <div className="space-y-1 sm:col-span-2 lg:col-span-3">
              <Label htmlFor="pat-history">Relevant Medical History</Label>
              <Textarea
                id="pat-history"
                rows={2}
                value={medicalHistorySummary}
                onChange={(e) => setMedicalHistorySummary(e.target.value)}
                placeholder="Prior illnesses, surgeries, chronic conditions, previous treatments or vaccination background"
              />
            </div>

            <div className="space-y-1 sm:col-span-2 lg:col-span-3">
              <Label htmlFor="pat-notes">Additional Notes</Label>
              <Textarea id="pat-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Temperament, feeding, or herd management notes" />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setShowRegister(false)}>Cancel</Button>
            <Button type="submit" disabled={saving || uploadingPhoto}>
              {saving ? 'Registering…' : isOnline ? 'Register animal' : 'Save Offline'}
            </Button>
          </div>
        </form>
      )}

      {/* Filters & QR/ID Quick Lookup */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-400" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, tag, owner…"
              className="pl-9"
            />
          </div>
          <Select value={speciesFilter} onChange={(e) => setSpeciesFilter(e.target.value)} className="w-40">
            <option value="all">All Species</option>
            {speciesOptions.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
        </div>
        <form onSubmit={(e) => void handleQrLookup(e)} className="flex items-center gap-2">
          <div className="relative w-52">
            <QrCode className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-forest-700" aria-hidden="true" />
            <Input
              value={qrLookupInput}
              onChange={(e) => setQrLookupInput(e.target.value)}
              placeholder="Scan QR / HVS-ANM…"
              aria-label="Quick QR or animal ID lookup"
              className="pl-8 font-mono text-xs"
            />
          </div>
          <Button type="submit" variant="outline" size="sm" disabled={qrLookupBusy || !qrLookupInput.trim()}>
            {qrLookupBusy ? 'Finding…' : 'Open ID'}
          </Button>
        </form>
      </div>

      {/* Patient Directory Table */}
      <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-5 py-3">Animal ID</th>
              <th className="px-5 py-3">Name / Tag</th>
              <th className="px-5 py-3">Species / Breed</th>
              <th className="px-5 py-3">Owner</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {loading ? (
              <tr><td colSpan={6} className="px-5 py-10 text-center text-ink-500">Loading patients…</td></tr>
            ) : patients.length === 0 ? (
              <tr><td colSpan={6} className="px-5 py-10 text-center text-ink-500">No animals yet. Register the first one above.</td></tr>
            ) : (
              patients.slice(0, LIST_LIMIT).map((p) => (
                <tr key={p.id} className="hover:bg-sage-50/60">
                  <td className="px-5 py-3 font-semibold text-forest-900 tabular-nums">
                    {p.animalCode || `#${p.id}`}
                  </td>
                  <td className="px-5 py-3">
                    <button
                      type="button"
                      onClick={() => setSelectedAnimalId(p.id)}
                      className="font-semibold text-ink-900 hover:text-forest-800 hover:underline underline-offset-4"
                    >
                      {p.tagOrName}
                    </button>
                    {p.isGroupOrFlock && (
                      <p className="text-xs text-ink-500">Flock ({p.headCount})</p>
                    )}
                    {(p.allergies || p.medicalWarnings) && (
                      <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-amber-800">
                        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                        {p.allergies ? `Allergy: ${p.allergies}` : p.medicalWarnings}
                      </p>
                    )}
                  </td>
                  <td className="px-5 py-3 text-ink-700">
                    {p.species}{p.breed ? ` · ${p.breed}` : ''}
                  </td>
                  <td className="px-5 py-3 text-ink-700">
                    {p.customerName || '—'}
                    {p.farmName && <p className="text-xs text-ink-500">{p.farmName}</p>}
                  </td>
                  <td className="px-5 py-3 capitalize text-forest-800">{p.status}</td>
                  <td className="px-5 py-3 text-right whitespace-nowrap space-x-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => void openQrModal(p)}>
                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                      QR
                    </Button>
                    <Button type="button" size="sm" onClick={() => setSelectedAnimalId(p.id)}>
                      Open Profile
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        {patients.length >= LIST_LIMIT && (
          <p className="border-t border-sage-200 px-5 py-3 text-xs text-ink-600">
            Showing {LIST_LIMIT} animals. Search by name, number or owner to find others.
          </p>
        )}
      </section>

      {qrModalAnimal && (
        <Overlay className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 print:static print:bg-white print:p-0">
          <div className="w-full max-w-xs rounded-lg border border-sage-200 bg-white p-6 text-center space-y-3 shadow-xl print:border-forest-800 print:shadow-none">
            <div className="flex items-center justify-between print:justify-center">
              <span className="font-display text-sm font-bold text-ink-900">{qrModalAnimal.tagOrName}</span>
              <button type="button" onClick={() => setQrModalAnimal(null)} aria-label="Close" className="print:hidden">
                <X className="h-4 w-4 text-ink-500" />
              </button>
            </div>
            {qrModalUrl && (
              <img src={qrModalUrl} alt="Patient QR code" className="mx-auto h-48 w-48 rounded border border-sage-200 p-2" />
            )}
            <p className="text-xs font-semibold text-forest-900 tabular-nums">
              {qrModalAnimal.animalCode || `HVS-${qrModalAnimal.id}`}
            </p>
            <p className="text-xs text-ink-600">{qrModalAnimal.species} · {qrModalAnimal.customerName || '—'}</p>
            <p className="text-xs text-ink-400">Hope Veterinary Services — Animal Identification Tag</p>
            <div className="flex gap-2 justify-center pt-1 print:hidden">
              <Button type="button" size="sm" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                Print ID Tag
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelectedAnimalId(qrModalAnimal.id);
                  setQrModalAnimal(null);
                }}
              >
                Open File
              </Button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}
