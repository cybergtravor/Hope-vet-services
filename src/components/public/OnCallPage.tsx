/**
 * @fileoverview Urgent On-Call Veterinary Services page (`/on-call`).
 * Highlights direct phone/WhatsApp dispatch lines, lists urgent triage scenarios,
 * supports optional photo attachment upload, and saves requests offline when disconnected.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ImagePlus,
  MessageCircle,
  Phone,
  Search,
  WifiOff,
  X,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { ON_CALL_SCENARIOS } from '@/src/config/services-catalog.ts';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus.ts';
import { offlineDb, type LocalCachedRecord } from '@/src/lib/offline-db.ts';
import {
  formatUrgencyLabel,
  getRequestLifecycleBadge,
  getUrgencyBadgeClass,
} from '@/src/lib/request-status.ts';
import { queueOfflineMutation, queuePendingFileUpload } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

const SPECIES_OPTIONS = [
  'Dog',
  'Cat',
  'Cattle',
  'Goat',
  'Sheep',
  'Poultry / Flock',
  'Pig',
  'Horse',
  'Other',
];

const URGENCY_OPTIONS = [
  { value: 'emergency', label: 'Emergency — Immediate attention needed' },
  { value: 'urgent', label: 'Urgent — Same-day assessment needed' },
  { value: 'soon', label: 'Soon — Within 24 to 48 hours' },
  { value: 'routine', label: 'Routine — Scheduled farm/home assistance' },
] as const;

export function OnCallPage() {
  usePageSeo({
    title: 'On-Call Veterinary Services in Entebbe | Hope Veterinary Services',
    description:
      'Request urgent on-call veterinary assistance for sick animals, livestock emergencies, poultry health concerns, injuries, and difficult births in Abaita Ababiri, Entebbe, Uganda.',
    path: '/on-call',
  });

  const isOnline = useOnlineStatus();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [animalType, setAnimalType] = useState('Cattle');
  const [animalName, setAnimalName] = useState('');
  const [animalCount, setAnimalCount] = useState('1');
  const [scenario, setScenario] = useState<string>(ON_CALL_SCENARIOS[0]);
  const [urgency, setUrgency] = useState<'routine' | 'soon' | 'urgent' | 'emergency'>('urgent');
  const [preferredContactMethod, setPreferredContactMethod] = useState<'phone' | 'whatsapp'>('phone');
  const [notes, setNotes] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [offlinePhotoFile, setOfflinePhotoFile] = useState<File | null>(null);
  const [offlinePhotoPreview, setOfflinePhotoPreview] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<'submitted' | 'queued' | null>(null);
  const [successStatus, setSuccessStatus] = useState<string | null>(null);
  const [successHadQueuedPhoto, setSuccessHadQueuedPhoto] = useState(false);
  const [bookingRef, setBookingRef] = useState<string | null>(null);

  const [localRequests, setLocalRequests] = useState<LocalCachedRecord[]>([]);
  const [lookupRef, setLookupRef] = useState('');
  const [lookupPhone, setLookupPhone] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<{
    bookingRef: string | null;
    animalName?: string | null;
    animalSpecies: string;
    serviceType: string;
    urgency?: string | null;
    status: string;
    assignedToName?: string | null;
    declineReason?: string | null;
    photoUrl?: string | null;
  } | null>(null);

  const loadLocalRequests = useCallback(async () => {
    try {
      const items = await offlineDb.serviceRequests.reverse().sortBy('updatedAt');
      setLocalRequests(items.filter((x) => x.data['requestKind'] === 'on_call').slice(0, 8));
    } catch {
      setLocalRequests([]);
    }
  }, []);

  useEffect(() => {
    void loadLocalRequests();
  }, [loadLocalRequests]);

  useEffect(() => {
    return () => {
      if (offlinePhotoPreview) URL.revokeObjectURL(offlinePhotoPreview);
    };
  }, [offlinePhotoPreview]);

  const clearPhotoSelection = () => {
    setPhotoUrl(null);
    setOfflinePhotoFile(null);
    if (offlinePhotoPreview) {
      URL.revokeObjectURL(offlinePhotoPreview);
      setOfflinePhotoPreview(null);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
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
    if (!isOnline) {
      if (offlinePhotoPreview) URL.revokeObjectURL(offlinePhotoPreview);
      setPhotoUrl(null);
      setOfflinePhotoFile(file);
      setOfflinePhotoPreview(URL.createObjectURL(file));
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setUploadingPhoto(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });
      const res = await fetch('/api/public/uploads/request-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? 'Could not upload photograph.');
      }
      const data = (await res.json()) as { url: string };
      if (offlinePhotoPreview) {
        URL.revokeObjectURL(offlinePhotoPreview);
        setOfflinePhotoPreview(null);
      }
      setOfflinePhotoFile(null);
      setPhotoUrl(data.url);
    } catch {
      if (offlinePhotoPreview) URL.revokeObjectURL(offlinePhotoPreview);
      setPhotoUrl(null);
      setOfflinePhotoFile(file);
      setOfflinePhotoPreview(URL.createObjectURL(file));
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const parsedCount = Number.parseInt(animalCount, 10);
    if (!Number.isFinite(parsedCount) || parsedCount < 1) {
      setError('Please enter a valid number of animals affected (at least 1).');
      return;
    }
    if (!notes.trim() || notes.trim().length < 5) {
      setError('Please briefly describe the problem so our veterinarian can triage effectively.');
      return;
    }

    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      requestKind: 'on_call' as const,
      fullName: fullName.trim(),
      phone: phone.trim(),
      location: location.trim(),
      animalType,
      animalName: animalName.trim() || null,
      animalCount: parsedCount,
      serviceType: `On-Call: ${scenario}`,
      urgency,
      preferredContactMethod,
      notes: notes.trim(),
      photoUrl: photoUrl || null,
    };

    const pendingPhotoFile = offlinePhotoFile;
    const hadOfflinePhoto = Boolean(offlinePhotoFile);

    const resetForm = () => {
      setFullName('');
      setPhone('');
      setLocation('');
      setAnimalName('');
      setAnimalCount('1');
      setNotes('');
      clearPhotoSelection();
    };

    setSubmitting(true);
    setBookingRef(null);
    setSuccessStatus(null);
    setSuccessHadQueuedPhoto(false);
    try {
      if (!isOnline) {
        await queueOfflineMutation('service_requests', 'create', payload, clientMutationId);
        if (pendingPhotoFile) {
          await queuePendingFileUpload({
            entityType: 'service_requests',
            entityMutationId: clientMutationId,
            file: pendingPhotoFile,
            fileName: pendingPhotoFile.name,
            mimeType: pendingPhotoFile.type || 'image/jpeg',
          });
        }
        await loadLocalRequests();
        setSuccessHadQueuedPhoto(hadOfflinePhoto);
        setSuccess('queued');
      } else {
        const res = await fetch('/api/service-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error ?? 'Could not submit your on-call request.');
        }
        const data = (await res.json().catch(() => ({}))) as {
          request?: { id?: number; bookingRef?: string | null; status?: string };
        };
        const ref = data.request?.bookingRef ?? null;
        const serverStatus = data.request?.status ?? 'pending';
        setBookingRef(ref);
        setSuccessStatus(serverStatus);
        setSuccess('submitted');
        try {
          await offlineDb.serviceRequests.put({
            clientMutationId,
            serverId: data.request?.id,
            entityType: 'service_requests',
            data: { ...payload, bookingRef: ref, serverStatus },
            syncState: 'synced',
            version: 1,
            updatedAt: new Date().toISOString(),
          });
          await loadLocalRequests();
        } catch {
          // Non-critical cache failure
        }
      }
      resetForm();
    } catch (err) {
      try {
        if (err instanceof TypeError) {
          await queueOfflineMutation('service_requests', 'create', payload, clientMutationId);
          if (pendingPhotoFile) {
            await queuePendingFileUpload({
              entityType: 'service_requests',
              entityMutationId: clientMutationId,
              file: pendingPhotoFile,
              fileName: pendingPhotoFile.name,
              mimeType: pendingPhotoFile.type || 'image/jpeg',
            });
          }
          await loadLocalRequests();
          setSuccessHadQueuedPhoto(hadOfflinePhoto);
          setSuccess('queued');
          resetForm();
          return;
        }
      } catch {
        // Ignore queue error and show main error
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to send your request. Please call +256766781392 immediately.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupResult(null);
    setLookupLoading(true);
    try {
      const res = await fetch(
        `/api/public/appointments/lookup?ref=${encodeURIComponent(lookupRef.trim())}&phone=${encodeURIComponent(lookupPhone.trim())}`,
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        record?: typeof lookupResult;
      };
      if (!res.ok || !data.record) {
        setLookupError(data.error ?? 'Request not found.');
        return;
      }
      setLookupResult(data.record);
    } catch {
      setLookupError('Unable to check status while offline.');
    } finally {
      setLookupLoading(false);
    }
  };

  return (
    <div>
      {/* Header */}
      <section className="border-b border-sage-200 bg-forest-900 py-14 text-white lg:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-medium text-gold-100">
            On-Call Veterinary Services · Abaita Ababiri & Entebbe Area
          </p>
          <h1 className="mt-2 max-w-3xl font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Request urgent or on-call veterinary assistance.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-sage-100">
            When an animal falls suddenly ill, sustains an injury, or experiences a birthing
            emergency, speak with us directly or send the details below so Mukisa Isa can triage
            promptly.
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            {BUSINESS.phones.map((phoneItem, idx) => (
              <a
                key={phoneItem.raw}
                href={phoneItem.href}
                className={`inline-flex h-11 items-center gap-2 rounded-md px-5 text-sm font-semibold font-mono tabular-nums transition-colors ${
                  idx === 0
                    ? 'bg-gold-500 text-white hover:bg-gold-600'
                    : 'border border-sage-200/40 bg-transparent text-white hover:bg-forest-800'
                }`}
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                Call {phoneItem.display}
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* Important Dispatch Disclaimer */}
      <section className="mx-auto max-w-7xl px-4 pt-10 sm:px-6 lg:px-8">
        <div
          role="note"
          className="flex items-start gap-3.5 rounded-lg border border-gold-500/60 bg-gold-100/70 p-5 text-ink-900"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-gold-700" aria-hidden="true" />
          <div className="text-sm leading-relaxed">
            <p className="font-semibold">Important notice about online on-call requests</p>
            <p className="mt-1 text-ink-800">
              Submitting this online form does <strong>not</strong> automatically mean a
              veterinarian has accepted the call or is travelling to your location. Your request is
              only confirmed once you receive a direct phone call or WhatsApp reply from Hope
              Veterinary Services. For acute emergencies, please call{' '}
              <a href={BUSINESS.phones[0].href} className="font-mono font-semibold underline tabular-nums">
                {BUSINESS.phones[0].display}
              </a>{' '}
              or{' '}
              <a href={BUSINESS.phones[1].href} className="font-mono font-semibold underline tabular-nums">
                {BUSINESS.phones[1].display}
              </a>{' '}
              immediately.
            </p>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="grid gap-10 lg:grid-cols-12">
          {/* Scenarios & Direct Contact */}
          <div className="space-y-6 lg:col-span-4">
            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                When to use On-Call Services
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm text-ink-700">
                {ON_CALL_SCENARIOS.map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <span
                      className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-gold-600"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Immediate Telephone & WhatsApp
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-ink-600">
                Calling directly allows the fastest assessment of urgency and travel availability.
              </p>
              <div className="mt-4 space-y-3">
                {BUSINESS.phones.map((phoneItem) => (
                  <div
                    key={phoneItem.raw}
                    className="flex items-center justify-between gap-2 rounded-md border border-sage-200 bg-sage-50/70 px-3.5 py-2.5"
                  >
                    <a
                      href={phoneItem.href}
                      className="font-mono text-sm font-semibold text-forest-900 hover:underline underline-offset-4 tabular-nums"
                    >
                      {phoneItem.display}
                    </a>
                    <a
                      href={phoneItem.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-forest-800 hover:underline underline-offset-4"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      WhatsApp
                    </a>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-xs text-ink-500">
                Never administer prescription medicines or attempt invasive procedures while
                waiting for veterinary guidance.
              </p>
            </div>

            {/* Lookup by Reference */}
            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Check On-Call Status
              </h2>
              <form onSubmit={(e) => void handleLookup(e)} className="mt-3 space-y-2.5">
                <Input
                  value={lookupRef}
                  onChange={(e) => setLookupRef(e.target.value)}
                  placeholder="Reference e.g. HVS-OC-…"
                  className="font-mono text-xs uppercase"
                  required
                />
                <Input
                  type="tel"
                  value={lookupPhone}
                  onChange={(e) => setLookupPhone(e.target.value)}
                  placeholder="Phone number used"
                  required
                />
                <Button type="submit" variant="outline" size="sm" className="w-full" disabled={lookupLoading || !isOnline}>
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  {lookupLoading ? 'Checking…' : 'Check Status'}
                </Button>
              </form>
              {lookupError && <p className="mt-2.5 text-xs text-red-700">{lookupError}</p>}
              {lookupResult && (() => {
                const badge = getRequestLifecycleBadge({
                  syncState: 'synced',
                  isOnline,
                  serverStatus: lookupResult.status,
                  hasServerAck: true,
                });
                return (
                  <div className="mt-3 space-y-1.5 border-t border-sage-100 pt-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-ink-900">{lookupResult.bookingRef}</span>
                      <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="text-ink-700">
                      {lookupResult.animalName ? `${lookupResult.animalName} · ` : ''}
                      {lookupResult.animalSpecies}
                    </p>
                    {lookupResult.assignedToName && (
                      <p className="text-ink-600">Assigned: {lookupResult.assignedToName}</p>
                    )}
                    {lookupResult.declineReason && (
                      <p className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-rose-800">
                        Reason: {lookupResult.declineReason}
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>

            {localRequests.length > 0 && (
              <div className="rounded-lg border border-sage-200 bg-white p-6">
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Saved on This Device
                </h2>
                <ul className="mt-3 divide-y divide-sage-100 text-xs">
                  {localRequests.map((rec) => {
                    const d = rec.data;
                    const ref = typeof d['bookingRef'] === 'string' ? d['bookingRef'] : null;
                    const serverStatus = typeof d['serverStatus'] === 'string' ? d['serverStatus'] : null;
                    const badge = getRequestLifecycleBadge({
                      syncState: rec.syncState,
                      isOnline,
                      serverStatus,
                      hasServerAck: rec.syncState === 'synced' && Boolean(ref || serverStatus),
                    });
                    return (
                      <li key={rec.clientMutationId} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getUrgencyBadgeClass(String(d['urgency'] ?? 'routine'))}`}>
                            {formatUrgencyLabel(String(d['urgency'] ?? 'routine'))}
                          </span>
                          <span className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-ink-800 font-medium truncate">
                          {d['animalName'] ? `${String(d['animalName'])} · ` : ''}
                          {String(d['animalType'] ?? '')} ({String(d['animalCount'] ?? 1)})
                        </p>
                        {ref && <p className="font-mono text-[11px] text-forest-900">Ref: {ref}</p>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>

          {/* Dedicated On-Call Form */}
          <div className="lg:col-span-8">
            <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-xl font-bold tracking-tight text-ink-900">
                    On-Call Assistance Request Form
                  </h2>
                  <p className="mt-1 text-sm text-ink-600">
                    Provide accurate location landmarks and animal details to speed up confirmation.
                  </p>
                </div>
                {!isOnline && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800">
                    <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Offline request queueing active
                  </span>
                )}
              </div>

              {success && (() => {
                const badge = getRequestLifecycleBadge({
                  syncState: success === 'queued' ? 'pending' : 'synced',
                  isOnline,
                  serverStatus: successStatus ?? 'pending',
                  hasServerAck: success === 'submitted',
                });
                return (
                  <div
                    role="status"
                    className="mt-6 flex items-start gap-3 rounded-md border border-sage-300 bg-sage-100 p-4 text-sm text-forest-900"
                  >
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-forest-800" aria-hidden="true" />
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-flex rounded border px-2 py-0.5 text-xs font-semibold ${badge.className}`}>
                          {badge.label}
                        </span>
                        {bookingRef && (
                          <span className="font-mono text-xs font-bold tabular-nums">
                            Ref: {bookingRef}
                          </span>
                        )}
                      </div>
                      {successHadQueuedPhoto && (
                        <p className="text-xs text-amber-800">
                          Your attached photograph is saved on this device and will upload automatically when connected.
                        </p>
                      )}
                      <p className="text-ink-700">
                        Reminder: Submitting this request does <strong>not</strong> confirm a
                        veterinarian is dispatched or travelling to you yet. If urgent, please call{' '}
                        <a href={BUSINESS.phones[0].href} className="font-mono font-semibold underline tabular-nums">
                          {BUSINESS.phones[0].display}
                        </a>{' '}
                        or{' '}
                        <a href={BUSINESS.phones[1].href} className="font-mono font-semibold underline tabular-nums">
                          {BUSINESS.phones[1].display}
                        </a>{' '}
                        now.
                      </p>
                    </div>
                  </div>
                );
              })()}

              {error && (
                <div
                  role="alert"
                  className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  {error}
                </div>
              )}

              <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-name">Customer name</Label>
                    <Input
                      id="oc-name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                      placeholder="Your full name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-phone">Telephone number</Label>
                    <Input
                      id="oc-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      required
                      placeholder="+256 7XX XXX XXX"
                    />
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-location">Location / farm directions</Label>
                    <Input
                      id="oc-location"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      required
                      placeholder="e.g. Abaita Ababiri, near stage / landmark"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-animal-name">Animal name / tag / flock (optional)</Label>
                    <Input
                      id="oc-animal-name"
                      value={animalName}
                      onChange={(e) => setAnimalName(e.target.value)}
                      placeholder="e.g. Bella, Ear tag #12, Broiler Pen B"
                    />
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-species">Animal species</Label>
                    <Select
                      id="oc-species"
                      value={animalType}
                      onChange={(e) => setAnimalType(e.target.value)}
                    >
                      {SPECIES_OPTIONS.map((sp) => (
                        <option key={sp} value={sp}>
                          {sp}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-count">Number affected</Label>
                    <Input
                      id="oc-count"
                      type="number"
                      min={1}
                      max={100000}
                      value={animalCount}
                      onChange={(e) => setAnimalCount(e.target.value)}
                      required
                      className="font-mono tabular-nums"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-contact-method">Preferred contact</Label>
                    <Select
                      id="oc-contact-method"
                      value={preferredContactMethod}
                      onChange={(e) =>
                        setPreferredContactMethod(e.target.value === 'whatsapp' ? 'whatsapp' : 'phone')
                      }
                    >
                      <option value="phone">Phone call</option>
                      <option value="whatsapp">WhatsApp</option>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-scenario">Situation</Label>
                    <Select
                      id="oc-scenario"
                      value={scenario}
                      onChange={(e) => setScenario(e.target.value)}
                    >
                      {ON_CALL_SCENARIOS.map((sc) => (
                        <option key={sc} value={sc}>
                          {sc}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="oc-urgency">Urgency level</Label>
                    <Select
                      id="oc-urgency"
                      value={urgency}
                      onChange={(e) =>
                        setUrgency(
                          e.target.value as 'routine' | 'soon' | 'urgent' | 'emergency',
                        )
                      }
                    >
                      {URGENCY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="oc-notes">Description of the problem</Label>
                  <Textarea
                    id="oc-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    required
                    className="min-h-[120px]"
                    placeholder="Describe observed signs, how long it has been happening, feeding changes, and any prior care already given."
                  />
                </div>

                {/* Optional Photo Upload */}
                <div className="space-y-2">
                  <Label htmlFor="oc-photo">Optional animal photograph (JPEG, PNG, or WebP, max 2 MB)</Label>
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      ref={fileInputRef}
                      id="oc-photo"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handlePhotoSelect(e)}
                      className="sr-only"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={uploadingPhoto}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImagePlus className="h-4 w-4" aria-hidden="true" />
                      {uploadingPhoto
                        ? 'Uploading…'
                        : photoUrl || offlinePhotoPreview
                          ? 'Replace Photograph'
                          : 'Attach Photograph'}
                    </Button>
                    {(photoUrl || offlinePhotoPreview) && (
                      <div className="flex items-center gap-2 rounded-md border border-sage-200 bg-sage-50 p-1.5 pr-2.5">
                        <img
                          src={photoUrl ?? offlinePhotoPreview ?? ''}
                          alt="Attached animal preview"
                          className="h-10 w-10 rounded object-cover"
                        />
                        <span className="text-xs text-forest-800">
                          {photoUrl ? 'Attached' : 'Saved on device for upload'}
                        </span>
                        <button
                          type="button"
                          onClick={clearPhotoSelection}
                          aria-label="Remove attached photograph"
                          className="text-ink-500 hover:text-red-700"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-sage-100 pt-5">
                  <p className="text-xs text-ink-500 max-w-md">
                    Not automatically dispatched. Our team will contact you to confirm availability.
                  </p>
                  <Button type="submit" variant="gold" size="lg" disabled={submitting}>
                    {submitting
                      ? 'Submitting…'
                      : isOnline
                        ? 'Submit On-Call Request'
                        : 'Save On-Call Request Offline'}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
