/**
 * @fileoverview Reusable public consultation, farm-visit, and product enquiry form.
 * Validated with React Hook Form + Zod. Posts directly to `POST /api/service-requests`
 * when online and automatically queues locally via `queueOfflineMutation` when offline
 * (or on network failure), preventing duplicate submissions with `clientMutationId`.
 */
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CheckCircle2, Clock } from 'lucide-react';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';

const requestSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name').max(120),
  phone: z.string().trim().min(7, 'Enter a valid phone number').max(30),
  location: z.string().trim().min(2, 'Enter your village, ward, or Entebbe address').max(200),
  animalType: z.string().min(1, 'Select the animal type'),
  serviceType: z.string().min(1, 'Select the service needed'),
  preferredDate: z.string().optional(),
  notes: z.string().max(1000).optional(),
});

type RequestFormValues = z.infer<typeof requestSchema>;

interface ServiceRequestFormProps {
  defaultServiceType?: string;
}

export function ServiceRequestForm({
  defaultServiceType = 'Veterinary Consultation',
}: ServiceRequestFormProps) {
  const isOnline = useOnlineStatus();
  const [submitState, setSubmitState] = useState<{
    mode: 'online' | 'offline';
    message: string;
  } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<RequestFormValues>({
    resolver: zodResolver(requestSchema),
    defaultValues: {
      fullName: '',
      phone: '',
      location: '',
      animalType: 'Cattle',
      serviceType: defaultServiceType,
      preferredDate: '',
      notes: '',
    },
  });

  const onSubmit = async (values: RequestFormValues) => {
    setSubmitError(null);
    setSubmitState(null);
    const clientMutationId = createMutationId();

    const saveOfflineFallback = async (reason?: string) => {
      await queueOfflineMutation(
        'service_requests',
        'create',
        { ...values },
        clientMutationId,
      );
      setSubmitState({
        mode: 'offline',
        message:
          reason ??
          'Saved safely on this device. Your request will sync automatically when connectivity returns.',
      });
      reset();
    };

    if (!isOnline) {
      await saveOfflineFallback();
      return;
    }

    try {
      const res = await fetch('/api/service-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...values,
          clientMutationId,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setSubmitError(
          data.error ??
            'Could not submit your request. Please call +256 766 781 392 directly.',
        );
        return;
      }
      setSubmitState({
        mode: 'online',
        message:
          'Your service request has been recorded. Hope Veterinary Services will follow up by phone.',
      });
      reset();
    } catch {
      await saveOfflineFallback(
        'Connection interrupted. Your request was saved locally and will sync automatically when online.',
      );
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="space-y-5" noValidate>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="req-fullName">Full name</Label>
          <Input
            id="req-fullName"
            placeholder="Your full name"
            autoComplete="name"
            {...register('fullName')}
          />
          {errors.fullName && (
            <p className="text-xs text-red-700">{errors.fullName.message}</p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="req-phone">Phone number</Label>
          <Input
            id="req-phone"
            type="tel"
            placeholder="+256 7XX XXX XXX"
            autoComplete="tel"
            {...register('phone')}
          />
          {errors.phone && (
            <p className="text-xs text-red-700">{errors.phone.message}</p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="req-location">Location / Farm address</Label>
        <Input
          id="req-location"
          placeholder="Abaita Ababiri, Entebbe, or nearby area"
          {...register('location')}
        />
        {errors.location && (
          <p className="text-xs text-red-700">{errors.location.message}</p>
        )}
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="req-animalType">Animal type</Label>
          <Select id="req-animalType" {...register('animalType')}>
            <option value="Cattle">Cattle</option>
            <option value="Goats">Goats</option>
            <option value="Sheep">Sheep</option>
            <option value="Pigs">Pigs</option>
            <option value="Poultry">Poultry</option>
            <option value="Dog">Dog</option>
            <option value="Cat">Cat</option>
            <option value="Multiple / Mixed Farm">Multiple / Mixed Farm</option>
          </Select>
          {errors.animalType && (
            <p className="text-xs text-red-700">{errors.animalType.message}</p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="req-serviceType">Service needed</Label>
          <Select id="req-serviceType" {...register('serviceType')}>
            {![
              'Veterinary Consultation',
              'Examination & Treatment',
              'Vaccination',
              'Deworming',
              'Disease Management',
              'Farm Visit',
              'On-Call Emergency',
              'Medicines, Feeds & Supplements',
            ].includes(defaultServiceType) && (
              <option value={defaultServiceType}>{defaultServiceType}</option>
            )}
            <option value="Veterinary Consultation">Veterinary Consultation</option>
            <option value="Examination & Treatment">Examination & Treatment</option>
            <option value="Vaccination">Vaccination</option>
            <option value="Deworming">Deworming</option>
            <option value="Disease Management">Disease Management</option>
            <option value="Farm Visit">Farm Visit</option>
            <option value="On-Call Emergency">On-Call Emergency</option>
            <option value="Medicines, Feeds & Supplements">Medicines, Feeds & Supplements</option>
          </Select>
          {errors.serviceType && (
            <p className="text-xs text-red-700">{errors.serviceType.message}</p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="req-preferredDate">Preferred date</Label>
          <Input id="req-preferredDate" type="date" {...register('preferredDate')} />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="req-notes">Symptoms or additional details</Label>
        <Textarea
          id="req-notes"
          placeholder="Briefly describe the animal count, observed signs, or supply enquiry"
          {...register('notes')}
        />
        {errors.notes && (
          <p className="text-xs text-red-700">{errors.notes.message}</p>
        )}
      </div>

      {submitError && (
        <div
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          role="alert"
        >
          {submitError}
        </div>
      )}

      {submitState && (
        <div
          className="flex items-start gap-3 rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900"
          role="status"
        >
          {submitState.mode === 'online' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
          ) : (
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-gold-600" aria-hidden="true" />
          )}
          <span>{submitState.message}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
        <p className="text-xs text-ink-500">
          {isOnline
            ? 'Requests are saved securely to the clinic database.'
            : 'Offline now: requests save locally and sync when reconnected.'}
        </p>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Submitting…' : 'Submit Service Request'}
        </Button>
      </div>
    </form>
  );
}
