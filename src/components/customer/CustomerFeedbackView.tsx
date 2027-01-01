/**
 * @fileoverview Customer Service Evaluation & Feedback view (`CustomerFeedbackView`).
 * Allows approved clients to rate clinic or farm visits (offline-queue capable via
 * `queueOfflineMutation('customer_feedback', ...)`) and view clinic responses.
 */
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Send, Star, WifiOff } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Label, Select, Textarea } from '@/src/components/ui/fields.tsx';

interface CustomerFeedbackItem {
  id: number;
  overallRating: number;
  professionalismRating: number | null;
  communicationRating: number | null;
  timelinessRating: number | null;
  wouldRecommend: boolean;
  serviceCategory: string;
  comment: string;
  status: string;
  staffResponse: string | null;
  respondedByName: string | null;
  createdAt: string;
}

const SERVICE_CATEGORIES = [
  'General Care',
  'Consultation & Diagnosis',
  'Vaccination & Deworming',
  'Farm Visit & Herd Care',
  'Surgery & Inpatient',
  'Pharmacy & Shop',
  'On-Call Emergency',
];

function StarPicker({
  label,
  value,
  onChange,
  optional,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  optional?: boolean;
}) {
  return (
    <div className="space-y-1">
      <span className="text-xs font-medium text-ink-700">
        {label} {optional ? <span className="text-ink-400 font-normal">(optional)</span> : null}
      </span>
      <div className="flex items-center gap-1" role="group" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            aria-label={`${label}: ${n} of 5`}
            className="rounded p-1 hover:bg-sage-50"
          >
            <Star
              className={`h-5 w-5 ${n <= value ? 'fill-gold-500 text-gold-600' : 'text-sage-300'}`}
              aria-hidden="true"
            />
          </button>
        ))}
        {value > 0 && <span className="ml-1 font-mono text-xs text-ink-600">{value}/5</span>}
      </div>
    </div>
  );
}

export function CustomerFeedbackView({
  isOnline,
  onSubmitted,
}: {
  isOnline: boolean;
  onSubmitted?: () => void;
}) {
  const [items, setItems] = useState<CustomerFeedbackItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [overall, setOverall] = useState(5);
  const [prof, setProf] = useState(5);
  const [comm, setComm] = useState(5);
  const [time, setTime] = useState(5);
  const [category, setCategory] = useState('General Care');
  const [recommend, setRecommend] = useState(true);
  const [comment, setComment] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const queued = await offlineDb.syncQueue
        .where('entityType')
        .equals('customer_feedback')
        .filter((q) => q.status === 'pending' || q.status === 'error')
        .count();
      setPendingCount(queued);
    } catch {
      setPendingCount(0);
    }

    if (!isOnline) {
      setLoading(false);
      return;
    }
    try {
      const res = await authFetch('/api/customer/feedback');
      if (res.ok) {
        const d = (await res.json()) as { feedback: CustomerFeedbackItem[] };
        setItems(d.feedback ?? []);
      }
    } catch {
      setError('Unable to load your submitted evaluations right now.');
    } finally {
      setLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (comment.trim().length < 5) {
      setError('Please share a brief comment (at least 5 characters).');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const payload = {
      overallRating: overall,
      professionalismRating: prof || null,
      communicationRating: comm || null,
      timelinessRating: time || null,
      wouldRecommend: recommend,
      serviceCategory: category,
      comment: comment.trim(),
    };
    const mutationId = createMutationId();
    try {
      if (!isOnline) {
        await queueOfflineMutation(
          'customer_feedback',
          'create',
          { ...payload, customerScoped: true },
          mutationId,
        );
        setComment('');
        setNotice('Thank you! Your feedback is saved locally and will send automatically when you reconnect.');
        await load();
        onSubmitted?.();
        return;
      }
      const res = await authFetch('/api/customer/feedback', {
        method: 'POST',
        body: JSON.stringify({ ...payload, clientMutationId: mutationId }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Unable to submit feedback.');
      setComment('');
      setNotice('Thank you for evaluating Hope Veterinary Services!');
      await load();
      onSubmitted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink-900">Service Feedback</h1>
          <p className="mt-1 text-xs text-ink-600">
            Rate your recent clinic or farm visit to help us keep improving veterinary care.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {(!isOnline || pendingCount > 0) && (
        <div className="flex items-center gap-2 rounded-lg border border-gold-300 bg-gold-50 px-4 py-2.5 text-xs text-ink-800">
          <WifiOff className="h-4 w-4 text-gold-700 shrink-0" aria-hidden="true" />
          {!isOnline
            ? 'Offline mode — you can write your feedback now and it will send when online.'
            : `${pendingCount} evaluation(s) waiting to sync.`}
        </div>
      )}

      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && (
        <div role="status" className="flex items-center gap-2 rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          {notice}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="rounded-xl border border-sage-200 bg-white p-6 space-y-5">
        <h2 className="font-display text-base font-bold text-ink-900">Share Your Experience</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <StarPicker label="Overall Experience" value={overall} onChange={setOverall} />
          <StarPicker label="Professionalism & Care" value={prof} onChange={setProf} optional />
          <StarPicker label="Communication & Advice" value={comm} onChange={setComm} optional />
          <StarPicker label="Timeliness" value={time} onChange={setTime} optional />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="cfb-cat">Service Received</Label>
            <Select id="cfb-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
              {SERVICE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </Select>
          </div>
          <div className="flex items-center gap-2.5 pt-6">
            <input
              id="cfb-rec"
              type="checkbox"
              checked={recommend}
              onChange={(e) => setRecommend(e.target.checked)}
              className="h-4 w-4 rounded border-sage-300 text-forest-800"
            />
            <Label htmlFor="cfb-rec">I would recommend Hope Veterinary Services</Label>
          </div>
        </div>

        <div className="space-y-1">
          <Label htmlFor="cfb-comment">Your Comments *</Label>
          <Textarea
            id="cfb-comment"
            required
            minLength={5}
            rows={4}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Tell us what went well or how we can serve you and your animals better…"
          />
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={submitting}>
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            {submitting ? 'Submitting…' : isOnline ? 'Submit Feedback' : 'Save Feedback Offline'}
          </Button>
        </div>
      </form>

      <section className="space-y-3">
        <h2 className="font-display text-sm font-bold text-ink-900">Your Previous Evaluations ({items.length})</h2>
        {items.length === 0 ? (
          <div className="rounded-xl border border-sage-200 bg-white p-6 text-center text-xs text-ink-500">
            No feedback submitted yet.
          </div>
        ) : (
          items.map((item) => (
            <article key={item.id} className="rounded-xl border border-sage-200 bg-white p-5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-gold-700">
                    {'★'.repeat(item.overallRating)}{'☆'.repeat(Math.max(0, 5 - item.overallRating))}
                  </span>
                  <span className="font-semibold text-ink-900">{item.serviceCategory}</span>
                </div>
                <span className="font-mono text-ink-500">{new Date(item.createdAt).toLocaleDateString('en-UG')}</span>
              </div>
              <p className="text-ink-700 leading-relaxed">{item.comment}</p>
              {item.staffResponse && (
                <div className="rounded-md border border-sage-200 bg-sage-50 p-3">
                  <p className="font-semibold text-forest-900">Response from {item.respondedByName || 'Hope Veterinary Services'}:</p>
                  <p className="mt-0.5 text-ink-700">{item.staffResponse}</p>
                </div>
              )}
            </article>
          ))
        )}
      </section>
    </div>
  );
}
