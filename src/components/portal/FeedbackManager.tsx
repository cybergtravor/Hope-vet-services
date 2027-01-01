/**
 * @fileoverview Staff Customer Feedback & Service Evaluation manager (`FeedbackManager`).
 * Displays rating KPIs, lets authorised staff respond to or resolve evaluations,
 * and allows users with `cms.manage` to publish approved client feedback as website testimonials.
 */
import { useCallback, useEffect, useState } from 'react';
import { Globe, MessageSquareQuote, RefreshCw, Star, X } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Label, Textarea } from '@/src/components/ui/fields.tsx';

interface FeedbackRow {
  id: number;
  customerId: number;
  customerName: string;
  customerLocation: string;
  customerPhone: string;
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
  publishedAsTestimonial: boolean;
  createdAt: string;
}

interface FeedbackSummary {
  total: number;
  unresolved: number;
  avgOverall: number;
  avgProfessionalism: number;
  avgCommunication: number;
  avgTimeliness: number;
  recommendPct: number;
}

export function FeedbackManager({
  canRespond,
  canPublishTestimonial,
}: {
  canRespond: boolean;
  canPublishTestimonial: boolean;
}) {
  const [rows, setRows] = useState<FeedbackRow[]>([]);
  const [summary, setSummary] = useState<FeedbackSummary>({
    total: 0,
    unresolved: 0,
    avgOverall: 0,
    avgProfessionalism: 0,
    avgCommunication: 0,
    avgTimeliness: 0,
    recommendPct: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState<FeedbackRow | null>(null);
  const [responseText, setResponseText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/feedback');
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Unable to load customer feedback.');
      }
      const d = (await res.json()) as { summary: FeedbackSummary; feedback: FeedbackRow[] };
      setSummary(d.summary);
      setRows(d.feedback ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load feedback.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitResponse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch(`/api/admin/feedback/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          staffResponse: responseText.trim(),
          status: 'resolved',
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Unable to save response.');
      setTarget(null);
      setResponseText('');
      setNotice('Response saved and visible to the client.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save response.');
    } finally {
      setBusy(false);
    }
  };

  const publishTestimonial = async (row: FeedbackRow) => {
    setError(null);
    setNotice(null);
    const res = await authFetch(`/api/admin/feedback/${row.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ publishAsTestimonial: true }),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(d.error || 'Unable to publish testimonial.');
      return;
    }
    setNotice('Published to Website Testimonials.');
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Customer Feedback &amp; Evaluations
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Review verified client service ratings, follow up on concerns, and publish standout reviews.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{notice}</div>}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Overall Average</p>
          <p className="mt-1 font-mono text-2xl font-bold text-forest-900 tabular-nums inline-flex items-center gap-1.5">
            <Star className="h-5 w-5 fill-gold-500 text-gold-600" aria-hidden="true" />
            {summary.total > 0 ? summary.avgOverall.toFixed(1) : '—'}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Would Recommend</p>
          <p className="mt-1 font-mono text-2xl font-bold text-ink-900 tabular-nums">
            {summary.total > 0 ? `${summary.recommendPct}%` : '—'}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Awaiting Response</p>
          <p className="mt-1 font-mono text-2xl font-bold text-gold-800 tabular-nums">{summary.unresolved}</p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Total Evaluations</p>
          <p className="mt-1 font-mono text-2xl font-bold text-ink-900 tabular-nums">{summary.total}</p>
        </div>
      </div>

      <div className="space-y-3">
        {loading && rows.length === 0 ? (
          <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
            Loading feedback evaluations…
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
            No customer feedback submitted yet. Approved clients can submit evaluations from their portal.
          </div>
        ) : (
          rows.map((row) => (
            <article key={row.id} className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-sm font-bold text-ink-900">{row.customerName}</span>
                    <span className="font-mono text-xs font-semibold text-gold-700">
                      {'★'.repeat(row.overallRating)}{'☆'.repeat(Math.max(0, 5 - row.overallRating))}
                    </span>
                    <span className="text-xs text-ink-500">· {row.serviceCategory}</span>
                    {row.publishedAsTestimonial && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-forest-800">
                        <Globe className="h-3 w-3" aria-hidden="true" />
                        Published
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-ink-500 mt-0.5">
                    {row.customerLocation || 'Uganda'} · {new Date(row.createdAt).toLocaleDateString('en-UG')} · {row.wouldRecommend ? 'Recommends clinic' : 'Did not recommend'}
                  </p>
                </div>
                <span className="capitalize text-xs font-semibold text-forest-900">{row.status}</span>
              </div>

              <p className="text-sm text-ink-800 leading-relaxed">{row.comment}</p>

              {(row.professionalismRating || row.communicationRating || row.timelinessRating) && (
                <div className="flex flex-wrap gap-4 text-[11px] text-ink-600 font-mono">
                  {row.professionalismRating && <span>Professionalism: {row.professionalismRating}/5</span>}
                  {row.communicationRating && <span>Communication: {row.communicationRating}/5</span>}
                  {row.timelinessRating && <span>Timeliness: {row.timelinessRating}/5</span>}
                </div>
              )}

              {row.staffResponse && (
                <div className="rounded-md border border-sage-200 bg-sage-50 p-3 text-xs text-ink-700">
                  <p className="font-semibold text-forest-900">Clinic response ({row.respondedByName || 'Staff'}):</p>
                  <p className="mt-0.5">{row.staffResponse}</p>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-1">
                {canPublishTestimonial && !row.publishedAsTestimonial && row.overallRating >= 4 && (
                  <Button type="button" variant="outline" size="sm" onClick={() => void publishTestimonial(row)}>
                    <MessageSquareQuote className="h-3.5 w-3.5" aria-hidden="true" />
                    Publish Testimonial
                  </Button>
                )}
                {canRespond && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setTarget(row);
                      setResponseText(row.staffResponse ?? '');
                    }}
                  >
                    {row.staffResponse ? 'Update Response' : 'Reply & Resolve'}
                  </Button>
                )}
              </div>
            </article>
          ))
        )}
      </div>

      {target && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void submitResponse(e)} className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-ink-900">Respond to {target.customerName}</h2>
              <button type="button" onClick={() => setTarget(null)} aria-label="Close"><X className="h-4 w-4 text-ink-500" /></button>
            </div>
            <p className="text-xs italic text-ink-600">“{target.comment}”</p>
            <div className="space-y-1">
              <Label htmlFor="fb-resp">Clinic Response</Label>
              <Textarea
                id="fb-resp"
                required
                rows={4}
                value={responseText}
                onChange={(e) => setResponseText(e.target.value)}
                placeholder="Thank you for your feedback…"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Send Response'}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
