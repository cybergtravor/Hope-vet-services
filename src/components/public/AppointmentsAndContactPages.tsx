/**
 * @fileoverview Public appointment booking (`/book`) and contact (`/contact`) pages.
 *
 * - `AppointmentBookingPage`: Live slot availability check, booking reference lookup,
 *   transactional conflict feedback, and offline queueing via `queueOfflineMutation`.
 * - `ContactPage`: Clinic location, phone/WhatsApp links, opening hours, interactive map,
 *   and offline-capable general enquiry submission form (`contact_messages`).
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  ImagePlus,
  MapPin,
  MessageCircle,
  Phone,
  Search,
  Send,
  WifiOff,
  X,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { DEFAULT_SERVICE_PAGES } from '@/src/config/services-catalog.ts';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus.ts';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';
import { offlineDb, type LocalCachedRecord } from '@/src/lib/offline-db.ts';
import { getRequestLifecycleBadge } from '@/src/lib/request-status.ts';
import { queueOfflineMutation, queuePendingFileUpload } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import {
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_TIME_SLOTS,
  type AppointmentStatus,
  type PublicSiteSettings,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { LocationMap } from './LocationMap.tsx';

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

const SERVICE_OPTIONS = [
  ...DEFAULT_SERVICE_PAGES.filter((s) => s.slug !== 'on-call-veterinary-services').map(
    (s) => s.title,
  ),
  'Veterinary Product / Feed Guidance',
  'Other Veterinary Consultation',
];

interface LookupResult {
  kind: string;
  record: {
    bookingRef: string | null;
    customerName: string;
    animalName?: string | null;
    animalSpecies: string;
    serviceType: string;
    appointmentDate?: string | null;
    appointmentTime?: string;
    location: string;
    status: string;
    declineReason?: string | null;
    assignedToName?: string | null;
    photoUrl?: string | null;
    urgency?: string | null;
    createdAt: string;
  };
}

function getTodayIso() {
  return clinicToday();
}

function statusDisplayLabel(status: string): string {
  if (status in APPOINTMENT_STATUS_LABELS) {
    return APPOINTMENT_STATUS_LABELS[status as AppointmentStatus];
  }
  return status.charAt(0).toUpperCase() + status.slice(1).replace('_', ' ');
}

function statusTextClass(status: string): string {
  if (status === 'confirmed' || status === 'completed') return 'text-forest-800';
  if (status === 'cancelled' || status === 'no_show' || status === 'conflict') return 'text-red-700';
  if (status === 'rescheduled' || status === 'scheduled') return 'text-gold-700';
  return 'text-ink-700';
}

export function AppointmentBookingPage({
  initialService,
  onNavigate,
}: {
  initialService?: string;
  onNavigate: (path: string) => void;
}) {
  usePageSeo({
    title: 'Book a Veterinary Appointment | Hope Veterinary Services',
    description:
      'Request a veterinary consultation, vaccination, deworming, animal treatment, or farm visit in Abaita Ababiri, Entebbe, Uganda. No account required.',
    path: '/book',
  });

  const isOnline = useOnlineStatus();
  const matchedService =
    SERVICE_OPTIONS.find((s) => s.toLowerCase() === initialService?.toLowerCase()) ??
    (initialService && initialService.trim() ? initialService : SERVICE_OPTIONS[0]);

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [animalName, setAnimalName] = useState('');
  const [animalSpecies, setAnimalSpecies] = useState('Dog');
  const [breed, setBreed] = useState('');
  const [animalAge, setAnimalAge] = useState('');
  const [serviceType, setServiceType] = useState(matchedService);
  const [appointmentDate, setAppointmentDate] = useState(getTodayIso());
  const [appointmentTime, setAppointmentTime] = useState<string>('09:00');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [additionalInfo, setAdditionalInfo] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [offlinePhotoFile, setOfflinePhotoFile] = useState<File | null>(null);
  const [offlinePhotoPreview, setOfflinePhotoPreview] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [checkingSlots, setCheckingSlots] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submissionResult, setSubmissionResult] = useState<{
    mode: 'submitted' | 'queued';
    bookingRef: string | null;
    serverStatus?: string | null;
    summary: string;
    hasQueuedPhoto?: boolean;
    whatsappShareUrl?: string;
    notificationNote?: string;
  } | null>(null);

  const [localBookings, setLocalBookings] = useState<LocalCachedRecord[]>([]);
  const [lookupRef, setLookupRef] = useState('');
  const [lookupPhone, setLookupPhone] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<LookupResult | null>(null);

  const loadLocalBookings = useCallback(async () => {
    try {
      const items = await offlineDb.appointments.reverse().sortBy('updatedAt');
      setLocalBookings(items.slice(0, 10));
    } catch {
      setLocalBookings([]);
    }
  }, []);

  useEffect(() => {
    void loadLocalBookings();
  }, [loadLocalBookings]);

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
    setFormError(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFormError('Please select a JPEG, PNG, or WebP photograph.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFormError('Photograph must be 2 MB or smaller.');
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
      // Fallback: queue photo locally so the booking is never blocked by weak connectivity
      if (offlinePhotoPreview) URL.revokeObjectURL(offlinePhotoPreview);
      setPhotoUrl(null);
      setOfflinePhotoFile(file);
      setOfflinePhotoPreview(URL.createObjectURL(file));
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const checkAvailability = useCallback(
    async (dateStr: string) => {
      if (!isOnline || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        setBookedSlots([]);
        return;
      }
      setCheckingSlots(true);
      try {
        const res = await fetch(
          `/api/public/appointments/availability?date=${encodeURIComponent(dateStr)}`,
        );
        if (res.ok) {
          const data = (await res.json()) as { bookedSlots: string[] };
          setBookedSlots(data.bookedSlots);
          if (data.bookedSlots.includes(appointmentTime)) {
            const firstFree = APPOINTMENT_TIME_SLOTS.find(
              (s) => !data.bookedSlots.includes(s.value),
            );
            setAppointmentTime(firstFree ? firstFree.value : '');
          }
        }
      } catch {
        setBookedSlots([]);
      } finally {
        setCheckingSlots(false);
      }
    },
    [isOnline, appointmentTime],
  );

  useEffect(() => {
    void checkAvailability(appointmentDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointmentDate, isOnline]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmissionResult(null);

    if (!appointmentTime) {
      setFormError('Please choose an available appointment time slot.');
      return;
    }

    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      customerName: customerName.trim(),
      phone: phone.trim(),
      email: email.trim() || null,
      animalName: animalName.trim(),
      animalSpecies,
      breed: breed.trim() || null,
      animalAge: animalAge.trim() || null,
      serviceType,
      appointmentDate,
      appointmentTime,
      location: location.trim(),
      description: description.trim(),
      additionalInfo: additionalInfo.trim() || null,
      photoUrl: photoUrl || null,
    };

    const hadOfflinePhoto = Boolean(offlinePhotoFile);
    const pendingPhotoFile = offlinePhotoFile;

    const resetForm = () => {
      setCustomerName('');
      setPhone('');
      setEmail('');
      setAnimalName('');
      setBreed('');
      setAnimalAge('');
      setLocation('');
      setDescription('');
      setAdditionalInfo('');
      clearPhotoSelection();
    };

    setSubmitting(true);
    try {
      if (!isOnline) {
        await queueOfflineMutation('appointments', 'create', payload, clientMutationId);
        if (pendingPhotoFile) {
          await queuePendingFileUpload({
            entityType: 'appointments',
            entityMutationId: clientMutationId,
            file: pendingPhotoFile,
            fileName: pendingPhotoFile.name,
            mimeType: pendingPhotoFile.type || 'image/jpeg',
          });
        }
        await loadLocalBookings();
        setSubmissionResult({
          mode: 'queued',
          bookingRef: null,
          hasQueuedPhoto: hadOfflinePhoto,
          summary: `${animalName.trim()} (${animalSpecies}) · ${serviceType} · ${appointmentDate} at ${appointmentTime}`,
          notificationNote:
            'Your request is stored locally on this device and is NOT confirmed yet. It will submit automatically once internet returns and receive a booking reference from our clinic.',
        });
        resetForm();
        return;
      }

      const res = await fetch('/api/public/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        appointment?: { id: number; bookingRef: string; status: string };
        whatsappShareUrl?: string;
        notifications?: { note?: string };
      };

      if (!res.ok) {
        setFormError(body.error ?? 'Could not submit your appointment request.');
        if (res.status === 409) {
          void checkAvailability(appointmentDate);
        }
        return;
      }

      const bookingRef = body.appointment?.bookingRef ?? null;
      const nowIso = new Date().toISOString();
      // Cache submitted appointment locally so the customer sees its reference and status later
      try {
        await offlineDb.appointments.put({
          clientMutationId,
          serverId: body.appointment?.id,
          entityType: 'appointments',
          data: {
            ...payload,
            bookingRef,
            serverStatus: body.appointment?.status ?? 'pending',
          },
          syncState: 'synced',
          version: 1,
          updatedAt: nowIso,
        });
        await loadLocalBookings();
      } catch {
        // Non-critical local cache failure
      }

      setSubmissionResult({
        mode: 'submitted',
        bookingRef,
        serverStatus: body.appointment?.status ?? 'pending',
        summary: `${payload.animalName} (${payload.animalSpecies}) · ${payload.serviceType} · ${payload.appointmentDate} at ${payload.appointmentTime}`,
        whatsappShareUrl: body.whatsappShareUrl,
        notificationNote: body.notifications?.note,
      });
      resetForm();
      void checkAvailability(appointmentDate);
    } catch (err) {
      if (err instanceof TypeError) {
        await queueOfflineMutation('appointments', 'create', payload, clientMutationId);
        if (pendingPhotoFile) {
          await queuePendingFileUpload({
            entityType: 'appointments',
            entityMutationId: clientMutationId,
            file: pendingPhotoFile,
            fileName: pendingPhotoFile.name,
            mimeType: pendingPhotoFile.type || 'image/jpeg',
          });
        }
        await loadLocalBookings();
        setSubmissionResult({
          mode: 'queued',
          bookingRef: null,
          hasQueuedPhoto: hadOfflinePhoto,
          summary: `${payload.animalName} (${payload.animalSpecies}) · ${payload.serviceType} · ${payload.appointmentDate} at ${payload.appointmentTime}`,
          notificationNote:
            'Connection dropped — your booking was saved on this device and is NOT confirmed yet. It will sync automatically when online.',
        });
        resetForm();
      } else {
        setFormError('Unable to submit your request right now. Please call +256 766 781 392.');
      }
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
      const data = (await res.json().catch(() => ({}))) as LookupResult & { error?: string };
      if (!res.ok) {
        setLookupError(data.error ?? 'Booking not found.');
        return;
      }
      setLookupResult(data);
    } catch {
      setLookupError('Unable to check booking status while offline.');
    } finally {
      setLookupLoading(false);
    }
  };

  return (
    <div>
      {/* Header */}
      <section className="border-b border-sage-200 bg-white py-14 lg:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-medium text-forest-700">
            Appointments · No Account Required
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
            Book a veterinary appointment.
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-ink-600">
            Select your preferred date and available time slot below. Every request is checked for
            conflicts and reviewed by Hope Veterinary Services before confirmation.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3 rounded-lg border border-gold-400/60 bg-gold-50 px-4 py-3 text-xs text-ink-800">
            <AlertTriangle className="h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
            <span className="font-medium">
              Emergency or sudden illness? Do not wait for a scheduled slot.
            </span>
            <button
              type="button"
              onClick={() => onNavigate('/on-call')}
              className="inline-flex items-center gap-1.5 rounded-md bg-gold-600 px-3 py-1.5 font-semibold text-white hover:bg-gold-700"
            >
              Request On-Call Visit
            </button>
            <a
              href={BUSINESS.phones[0].href}
              className="inline-flex items-center gap-1 font-mono font-semibold text-forest-900 hover:underline underline-offset-4 tabular-nums"
            >
              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
              {BUSINESS.phones[0].display}
            </a>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="grid gap-10 lg:grid-cols-12">
          {/* Booking Form */}
          <div className="lg:col-span-8">
            <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sage-100 pb-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-ink-900">
                    Appointment Request Form
                  </h2>
                  <p className="mt-0.5 text-sm text-ink-600">
                    Fields marked optional can be left blank.
                  </p>
                </div>
                {!isOnline && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gold-700">
                    <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Offline booking enabled
                  </span>
                )}
              </div>

              {submissionResult && (
                <div
                  role="status"
                  className="mt-6 rounded-lg border border-sage-300 bg-sage-50 p-5 text-sm text-ink-900"
                >
                  <div className="flex items-start gap-3">
                    <CheckCircle2
                      className="mt-0.5 h-5 w-5 shrink-0 text-forest-800"
                      aria-hidden="true"
                    />
                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {(() => {
                          const badge = getRequestLifecycleBadge({
                            syncState: submissionResult.mode === 'queued' ? 'pending' : 'synced',
                            isOnline,
                            serverStatus: submissionResult.serverStatus ?? 'pending',
                            hasServerAck: submissionResult.mode === 'submitted',
                          });
                          return (
                            <span
                              className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          );
                        })()}
                        {submissionResult.bookingRef && (
                          <span className="font-mono text-sm font-bold text-forest-900 tabular-nums">
                            Ref: {submissionResult.bookingRef}
                          </span>
                        )}
                      </div>
                      <p className="font-medium text-ink-900">{submissionResult.summary}</p>
                      {submissionResult.hasQueuedPhoto && (
                        <p className="text-xs text-amber-800">
                          Attached photograph is saved on this device and will upload automatically with your booking.
                        </p>
                      )}
                      <p className="text-xs leading-relaxed text-ink-600">
                        {submissionResult.mode === 'submitted' ? (
                          <>
                            This appointment is <strong>not confirmed yet</strong> until an
                            authorised member of Hope Veterinary Services approves it.{' '}
                          </>
                        ) : null}
                        {submissionResult.notificationNote}
                      </p>
                      <div className="flex flex-wrap gap-3 pt-1">
                        {submissionResult.whatsappShareUrl && (
                          <a
                            href={submissionResult.whatsappShareUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-9 items-center gap-2 rounded-md bg-forest-800 px-4 text-xs font-medium text-white hover:bg-forest-900"
                          >
                            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Send Reference via WhatsApp
                          </a>
                        )}
                        <a
                          href={BUSINESS.phones[0].href}
                          className="inline-flex h-9 items-center gap-2 rounded-md border border-sage-300 bg-white px-4 font-mono text-xs font-medium text-forest-900 hover:bg-sage-50 tabular-nums"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          {BUSINESS.phones[0].display}
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {formError && (
                <div
                  role="alert"
                  className="mt-6 flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-6">
                {/* Customer Details */}
                <fieldset className="space-y-4">
                  <legend className="text-xs font-semibold uppercase tracking-wide text-forest-800">
                    Owner / Contact Details
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-name">Customer name</Label>
                      <Input
                        id="bk-name"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        required
                        placeholder="Full name"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-phone">Phone number</Label>
                      <Input
                        id="bk-phone"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        required
                        placeholder="+256 7XX XXX XXX"
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-email">Email address (optional)</Label>
                      <Input
                        id="bk-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@example.com"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-location">Location / area</Label>
                      <Input
                        id="bk-location"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        required
                        placeholder="e.g. Abaita Ababiri, Kitoro, Katabi"
                      />
                    </div>
                  </div>
                </fieldset>

                {/* Animal Details */}
                <fieldset className="space-y-4 border-t border-sage-100 pt-5">
                  <legend className="text-xs font-semibold uppercase tracking-wide text-forest-800">
                    Animal Information
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-animal-name">Animal name or identification</Label>
                      <Input
                        id="bk-animal-name"
                        value={animalName}
                        onChange={(e) => setAnimalName(e.target.value)}
                        required
                        placeholder="e.g. Bruno, Tag #04, Layer Flock A"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-species">Animal species</Label>
                      <Select
                        id="bk-species"
                        value={animalSpecies}
                        onChange={(e) => setAnimalSpecies(e.target.value)}
                      >
                        {SPECIES_OPTIONS.map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-breed">Breed (optional)</Label>
                      <Input
                        id="bk-breed"
                        value={breed}
                        onChange={(e) => setBreed(e.target.value)}
                        placeholder="e.g. Friesian cross, Boer, Local"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-age">Animal age (optional)</Label>
                      <Input
                        id="bk-age"
                        value={animalAge}
                        onChange={(e) => setAnimalAge(e.target.value)}
                        placeholder="e.g. 8 months, 3 years, 6 weeks"
                      />
                    </div>
                  </div>
                </fieldset>

                {/* Service & Scheduling */}
                <fieldset className="space-y-4 border-t border-sage-100 pt-5">
                  <legend className="text-xs font-semibold uppercase tracking-wide text-forest-800">
                    Service & Preferred Time Slot
                  </legend>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-service">Service requested</Label>
                      <Select
                        id="bk-service"
                        value={serviceType}
                        onChange={(e) => setServiceType(e.target.value)}
                      >
                        {!SERVICE_OPTIONS.includes(serviceType) && (
                          <option value={serviceType}>{serviceType}</option>
                        )}
                        {SERVICE_OPTIONS.map((svc) => (
                          <option key={svc} value={svc}>
                            {svc}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bk-date">Preferred appointment date</Label>
                      <Input
                        id="bk-date"
                        type="date"
                        min={getTodayIso()}
                        value={appointmentDate}
                        onChange={(e) => setAppointmentDate(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label>Preferred appointment time</Label>
                      <span className="text-xs text-ink-500">
                        {checkingSlots
                          ? 'Checking availability…'
                          : !isOnline
                            ? 'Availability will be verified upon sync'
                            : 'Taken slots are disabled to prevent double booking'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {APPOINTMENT_TIME_SLOTS.map((slot) => {
                        const taken = bookedSlots.includes(slot.value);
                        const selected = appointmentTime === slot.value && !taken;
                        return (
                          <button
                            key={slot.value}
                            type="button"
                            disabled={taken}
                            onClick={() => setAppointmentTime(slot.value)}
                            className={`rounded-md border px-2 py-2 text-xs font-medium font-mono tabular-nums transition-colors ${
                              taken
                                ? 'cursor-not-allowed border-sage-200 bg-sage-100 text-ink-400 line-through'
                                : selected
                                  ? 'border-forest-800 bg-forest-800 text-white'
                                  : 'border-sage-200 bg-white text-ink-800 hover:border-forest-700 hover:bg-sage-50'
                            }`}
                          >
                            {slot.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="bk-desc">Description of concern</Label>
                    <Textarea
                      id="bk-desc"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      required
                      className="min-h-[100px]"
                      placeholder="Describe symptoms, reason for check-up, vaccination needs, or flock/herd concerns."
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="bk-extra">Additional information (optional)</Label>
                    <Textarea
                      id="bk-extra"
                      value={additionalInfo}
                      onChange={(e) => setAdditionalInfo(e.target.value)}
                      className="min-h-[72px]"
                      placeholder="Gate directions, landmarks, or prior treatments given."
                    />
                  </div>

                  {/* Optional Animal Photograph */}
                  <div className="space-y-2">
                    <Label htmlFor="bk-photo">
                      Relevant animal photograph (optional · JPEG, PNG, or WebP, max 2 MB)
                    </Label>
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        ref={fileInputRef}
                        id="bk-photo"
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
                            alt="Selected animal preview"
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
                </fieldset>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-sage-100 pt-5">
                  <p className="max-w-md text-xs text-ink-500">
                    Submitting sends a booking request. Staff confirmation is required before the
                    appointment is finalised.
                  </p>
                  <Button type="submit" size="lg" disabled={submitting}>
                    <Calendar className="h-4 w-4" aria-hidden="true" />
                    {submitting
                      ? 'Submitting…'
                      : isOnline
                        ? 'Submit Appointment Request'
                        : 'Save Booking Offline'}
                  </Button>
                </div>
              </form>
            </div>
          </div>

          {/* Sidebar: Lookup & Local Saved Bookings */}
          <div className="space-y-6 lg:col-span-4">
            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Check Booking Status
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-600">
                Enter your booking reference and phone number to check whether staff have confirmed
                or rescheduled your request.
              </p>
              <form onSubmit={(e) => void handleLookup(e)} className="mt-4 space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="lk-ref">Booking reference</Label>
                  <Input
                    id="lk-ref"
                    value={lookupRef}
                    onChange={(e) => setLookupRef(e.target.value)}
                    placeholder="e.g. HVS-20261229-A1B2"
                    className="font-mono text-xs uppercase"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="lk-phone">Phone number</Label>
                  <Input
                    id="lk-phone"
                    type="tel"
                    value={lookupPhone}
                    onChange={(e) => setLookupPhone(e.target.value)}
                    placeholder="+256 7XX XXX XXX"
                    required
                  />
                </div>
                <Button type="submit" variant="outline" size="sm" className="w-full" disabled={lookupLoading || !isOnline}>
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  {lookupLoading ? 'Checking…' : 'Check Status'}
                </Button>
              </form>
              {lookupError && (
                <p className="mt-3 text-xs text-red-700" role="alert">
                  {lookupError}
                </p>
              )}
              {lookupResult && (() => {
                const badge = getRequestLifecycleBadge({
                  syncState: 'synced',
                  isOnline,
                  serverStatus: lookupResult.record.status,
                  hasServerAck: true,
                });
                return (
                  <div className="mt-4 space-y-2 border-t border-sage-100 pt-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-ink-900">
                        {lookupResult.record.bookingRef}
                      </span>
                      <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className={`font-medium ${statusTextClass(lookupResult.record.status)}`}>
                      Clinic status: {statusDisplayLabel(lookupResult.record.status)}
                    </p>
                    <p className="text-ink-700">{lookupResult.record.serviceType}</p>
                    <p className="text-ink-600">
                      {lookupResult.record.animalName
                        ? `${lookupResult.record.animalName} (${lookupResult.record.animalSpecies})`
                        : lookupResult.record.animalSpecies}
                    </p>
                    {lookupResult.record.appointmentDate && (
                      <p className="font-mono text-ink-600 tabular-nums">
                        {lookupResult.record.appointmentDate}
                        {lookupResult.record.appointmentTime
                          ? ` at ${lookupResult.record.appointmentTime}`
                          : ''}
                      </p>
                    )}
                    {lookupResult.record.assignedToName && (
                      <p className="text-ink-600">
                        Assigned to: <span className="font-medium text-ink-800">{lookupResult.record.assignedToName}</span>
                      </p>
                    )}
                    {lookupResult.record.declineReason && (
                      <p className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-800">
                        Reason: {lookupResult.record.declineReason}
                      </p>
                    )}
                    {lookupResult.record.photoUrl && (
                      <img
                        src={lookupResult.record.photoUrl}
                        alt="Attached animal photograph"
                        className="mt-1 h-20 w-20 rounded border border-sage-200 object-cover"
                      />
                    )}
                  </div>
                );
              })()}
            </div>

            {localBookings.length > 0 && (
              <div className="rounded-lg border border-sage-200 bg-white p-6">
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Saved on This Device
                </h2>
                <p className="mt-1 text-xs text-ink-600">
                  Local history of appointment requests created from this browser.
                </p>
                <ul className="mt-4 divide-y divide-sage-100 text-xs">
                  {localBookings.map((rec) => {
                    const d = rec.data;
                    const ref = typeof d['bookingRef'] === 'string' ? d['bookingRef'] : null;
                    const serverStatus =
                      typeof d['serverStatus'] === 'string' ? d['serverStatus'] : null;
                    const badge = getRequestLifecycleBadge({
                      syncState: rec.syncState,
                      isOnline,
                      serverStatus,
                      hasServerAck: rec.syncState === 'synced' && Boolean(ref || serverStatus),
                    });
                    return (
                      <li key={rec.clientMutationId} className="py-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-ink-900 truncate">
                            {String(d['serviceType'] ?? 'Appointment')}
                          </span>
                          <span
                            className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-ink-600">
                          {String(d['animalName'] ?? '')} ({String(d['animalSpecies'] ?? '')}) ·{' '}
                          <span className="font-mono tabular-nums">
                            {String(d['appointmentDate'] ?? '')}{' '}
                            {String(d['appointmentTime'] ?? '')}
                          </span>
                        </p>
                        {badge.detail && rec.syncState === 'synced' && serverStatus && serverStatus !== 'pending' && (
                          <p className="text-[11px] text-ink-500">{badge.detail}</p>
                        )}
                        {ref && (
                          <p className="font-mono text-[11px] font-semibold text-forest-900 tabular-nums">
                            Ref: {ref}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <div className="rounded-lg border border-sage-200 bg-sage-50/70 p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Direct Telephone Help
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-600">
                Prefer to schedule by phone? Call Hope Veterinary Services directly.
              </p>
              <div className="mt-4 space-y-2">
                {BUSINESS.phones.map((p) => (
                  <a
                    key={p.raw}
                    href={p.href}
                    className="flex items-center gap-2 font-mono text-sm font-semibold text-forest-900 hover:underline underline-offset-4 tabular-nums"
                  >
                    <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {p.display}
                  </a>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function ContactPage({ settings }: { settings: PublicSiteSettings }) {
  usePageSeo({
    title: 'Contact Hope Veterinary Services | Abaita Ababiri, Entebbe',
    description:
      'Contact Hope Veterinary Services in Abaita Ababiri, along Entebbe Road, Entebbe, Uganda. Call +256 766 781 392 or +256 746 523 215, view the area map, or send a message.',
    path: '/contact',
  });

  const isOnline = useOnlineStatus();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentMode, setSentMode] = useState<'submitted' | 'queued' | null>(null);

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSentMode(null);

    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      fullName: fullName.trim(),
      phone: phone.trim(),
      email: email.trim() || null,
      subject: subject.trim(),
      message: message.trim(),
    };

    setSubmitting(true);
    try {
      if (!isOnline) {
        await queueOfflineMutation('contact_messages', 'create', payload, clientMutationId);
        setSentMode('queued');
      } else {
        const res = await fetch('/api/public/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          setError(err.error ?? 'Unable to send your message right now.');
          return;
        }
        setSentMode('submitted');
      }
      setFullName('');
      setPhone('');
      setEmail('');
      setSubject('');
      setMessage('');
    } catch (err) {
      if (err instanceof TypeError) {
        await queueOfflineMutation('contact_messages', 'create', payload, clientMutationId);
        setSentMode('queued');
        setFullName('');
        setPhone('');
        setEmail('');
        setSubject('');
        setMessage('');
      } else {
        setError('Unable to send your message. Please call +256 766 781 392.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <section className="border-b border-sage-200 bg-white py-14 lg:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-medium text-forest-700">Contact & Location</p>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
            Reach Hope Veterinary Services.
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-relaxed text-ink-600">
            Located at {BUSINESS.location}. Call, message on WhatsApp, or send an inquiry using
            the form below.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16 space-y-12">
        {/* Top Row: Contact Details + Interactive Map */}
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold text-ink-900">
                  {BUSINESS.name}
                </h2>
                <div className="mt-3 flex items-start gap-3 text-sm text-ink-700">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-forest-800" aria-hidden="true" />
                  <span>{BUSINESS.location}</span>
                </div>
              </div>

              <div className="border-t border-sage-100 pt-4 space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-forest-800">
                  Telephone & WhatsApp
                </p>
                {BUSINESS.phones.map((phoneItem) => (
                  <div
                    key={phoneItem.raw}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sage-200 bg-sage-50/70 px-3.5 py-2.5"
                  >
                    <a
                      href={phoneItem.href}
                      className="inline-flex items-center gap-2 font-mono text-sm font-semibold text-forest-900 hover:underline underline-offset-4 tabular-nums"
                    >
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      {phoneItem.display}
                    </a>
                    <a
                      href={phoneItem.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-forest-800 hover:underline underline-offset-4"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      WhatsApp
                    </a>
                  </div>
                ))}
              </div>

              <div className="border-t border-sage-100 pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-forest-800">
                  Business Opening Hours
                </p>
                <div className="mt-2 flex items-start gap-2.5 text-sm text-ink-700">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
                  {settings.openingHours ? (
                    <p className="whitespace-pre-line">{settings.openingHours}</p>
                  ) : (
                    <p className="text-ink-500">
                      Opening hours will be listed once confirmed. Please call ahead before
                      visiting.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <LocationMap isOnline={isOnline} />
          </div>
        </div>

        {/* Contact Form */}
        <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8 lg:max-w-3xl">
          <h2 className="font-display text-xl font-bold text-ink-900">
            Send a General Message
          </h2>
          <p className="mt-1 text-sm text-ink-600">
            For booking a specific appointment slot, please use the Appointment Booking page.
          </p>

          {sentMode && (
            <div
              role="status"
              className="mt-5 flex items-start gap-3 rounded-md border border-sage-300 bg-sage-50 p-4 text-sm text-forest-900"
            >
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <p>
                {sentMode === 'queued'
                  ? 'Message saved offline. It will send automatically when your connection returns.'
                  : 'Thank you for reaching out. Your message has been received by Hope Veterinary Services.'}
              </p>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleContactSubmit(e)} className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ct-name">Full name</Label>
                <Input
                  id="ct-name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  placeholder="Your name"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ct-phone">Phone number</Label>
                <Input
                  id="ct-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                  placeholder="+256 7XX XXX XXX"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="ct-email">Email address (optional)</Label>
                <Input
                  id="ct-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ct-subject">Subject</Label>
                <Input
                  id="ct-subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  required
                  placeholder="e.g. Farm visit inquiry, product availability"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ct-message">Message</Label>
              <Textarea
                id="ct-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
                className="min-h-[120px]"
                placeholder="How can Hope Veterinary Services assist you?"
              />
            </div>
            <div className="pt-2">
              <Button type="submit" disabled={submitting}>
                <Send className="h-4 w-4" aria-hidden="true" />
                {submitting ? 'Sending…' : isOnline ? 'Send Message' : 'Save Message Offline'}
              </Button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
