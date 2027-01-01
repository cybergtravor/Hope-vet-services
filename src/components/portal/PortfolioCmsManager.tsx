/**
 * @fileoverview Veterinarian Portfolio CMS Manager (`PortfolioCmsManager`).
 * Provides CRUD tabs for Mukisa Isa's education/training, experience, practice areas,
 * gallery photography, and consent-gated case studies (`customerConsent` + `isPublished`).
 */
import { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2, Upload } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import type {
  PortfolioCaseRow,
  PortfolioEducationRow,
  PortfolioExperienceRow,
  PortfolioGalleryRow,
  PortfolioPracticeAreaRow,
  PublicSiteSettings,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';

type PortfolioSection =
  | 'profile'
  | 'education'
  | 'experience'
  | 'practice'
  | 'cases'
  | 'gallery';

async function uploadImageFile(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Please choose a JPEG, PNG, or WebP image file.');
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error('Image must be 2 MB or smaller.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
  const res = await authFetch('/api/admin/uploads/image', {
    method: 'POST',
    body: JSON.stringify({ dataUrl, originalName: file.name }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? 'Upload failed.');
  }
  const data = (await res.json()) as { url: string };
  return data.url;
}

export function PortfolioCmsManager() {
  const [section, setSection] = useState<PortfolioSection>('profile');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [settings, setSettings] = useState<PublicSiteSettings>({
    openingHours: '',
    facebookUrl: '',
    instagramUrl: '',
    xUrl: '',
    linkedinUrl: '',
    doctorPortraitUrl: '',
    doctorBioOverride: '',
    doctorDesignation: '',
    doctorIntro: '',
  });
  const [education, setEducation] = useState<PortfolioEducationRow[]>([]);
  const [experience, setExperience] = useState<PortfolioExperienceRow[]>([]);
  const [practiceAreas, setPracticeAreas] = useState<PortfolioPracticeAreaRow[]>([]);
  const [cases, setCases] = useState<PortfolioCaseRow[]>([]);
  const [gallery, setGallery] = useState<PortfolioGalleryRow[]>([]);

  // Education form
  const [eduEditId, setEduEditId] = useState<number | null>(null);
  const [eduForm, setEduForm] = useState({
    institution: 'Bukalasa Agricultural College',
    qualification: '',
    course: '',
    completionYear: '',
    certificates: '',
    entryType: 'education' as 'education' | 'training' | 'workshop',
    notes: '',
    isPublished: true,
  });

  // Experience form
  const [expEditId, setExpEditId] = useState<number | null>(null);
  const [expForm, setExpForm] = useState({
    organization: '',
    jobTitle: '',
    responsibilities: '',
    startDate: '',
    endDate: '',
    isCurrent: false,
    achievements: '',
    isPublished: false,
  });

  // Practice area form
  const [areaEditId, setAreaEditId] = useState<number | null>(null);
  const [areaForm, setAreaForm] = useState({
    title: '',
    description: '',
    isPublished: true,
  });

  // Case form
  const [caseEditId, setCaseEditId] = useState<number | null>(null);
  const [caseForm, setCaseForm] = useState({
    title: '',
    species: 'Cattle',
    presentingConcern: '',
    examinationSummary: '',
    treatmentApproach: '',
    outcome: '',
    photoUrls: [] as string[],
    caseDate: '',
    customerConsent: false,
    isPublished: false,
  });

  // Gallery form
  const [galForm, setGalForm] = useState({
    title: '',
    category: 'examination' as PortfolioGalleryRow['category'],
    caption: '',
    imageUrl: '',
    takenDate: '',
    isPublished: true,
  });

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [setRes, eduRes, expRes, areaRes, caseRes, galRes] = await Promise.all([
        fetch('/api/public/settings'),
        authFetch('/api/admin/portfolio/education'),
        authFetch('/api/admin/portfolio/experience'),
        authFetch('/api/admin/portfolio/practice-areas'),
        authFetch('/api/admin/portfolio/cases'),
        authFetch('/api/admin/portfolio/gallery'),
      ]);
      if (setRes.ok) {
        const d = (await setRes.json()) as { settings: PublicSiteSettings };
        setSettings({
          openingHours: d.settings.openingHours ?? '',
          facebookUrl: d.settings.facebookUrl ?? '',
          instagramUrl: d.settings.instagramUrl ?? '',
          xUrl: d.settings.xUrl ?? '',
          linkedinUrl: d.settings.linkedinUrl ?? '',
          doctorPortraitUrl: d.settings.doctorPortraitUrl ?? '',
          doctorBioOverride: d.settings.doctorBioOverride ?? '',
          doctorDesignation: d.settings.doctorDesignation ?? '',
          doctorIntro: d.settings.doctorIntro ?? '',
        });
      }
      if (eduRes.ok) setEducation(((await eduRes.json()) as { items: PortfolioEducationRow[] }).items);
      if (expRes.ok) setExperience(((await expRes.json()) as { items: PortfolioExperienceRow[] }).items);
      if (areaRes.ok) setPracticeAreas(((await areaRes.json()) as { items: PortfolioPracticeAreaRow[] }).items);
      if (caseRes.ok) setCases(((await caseRes.json()) as { items: PortfolioCaseRow[] }).items);
      if (galRes.ok) setGallery(((await galRes.json()) as { items: PortfolioGalleryRow[] }).items);
    } catch {
      setError('Unable to load portfolio CMS records.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const notify = (msg: string) => {
    setError(null);
    setStatus(msg);
  };

  const fail = (msg: string) => {
    setStatus(null);
    setError(msg);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/cms/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
    if (!res.ok) {
      fail('Failed to save profile details.');
      return;
    }
    notify('Doctor profile updated.');
  };

  const handlePortraitUpload = async (file: File) => {
    setUploading(true);
    try {
      const url = await uploadImageFile(file);
      setSettings((s) => ({ ...s, doctorPortraitUrl: url }));
      notify('Portrait uploaded. Click Save Profile to publish.');
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveEducation = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = eduEditId
      ? `/api/admin/portfolio/education/${eduEditId}`
      : '/api/admin/portfolio/education';
    const res = await authFetch(url, {
      method: eduEditId ? 'PATCH' : 'POST',
      body: JSON.stringify(eduForm),
    });
    if (!res.ok) {
      fail('Unable to save education entry.');
      return;
    }
    setEduEditId(null);
    setEduForm({
      institution: 'Bukalasa Agricultural College',
      qualification: '',
      course: '',
      completionYear: '',
      certificates: '',
      entryType: 'education',
      notes: '',
      isPublished: true,
    });
    notify('Education entry saved.');
    await loadAll();
  };

  const handleSaveExperience = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = expEditId
      ? `/api/admin/portfolio/experience/${expEditId}`
      : '/api/admin/portfolio/experience';
    const res = await authFetch(url, {
      method: expEditId ? 'PATCH' : 'POST',
      body: JSON.stringify(expForm),
    });
    if (!res.ok) {
      fail('Unable to save experience entry.');
      return;
    }
    setExpEditId(null);
    setExpForm({
      organization: '',
      jobTitle: '',
      responsibilities: '',
      startDate: '',
      endDate: '',
      isCurrent: false,
      achievements: '',
      isPublished: false,
    });
    notify('Experience entry saved.');
    await loadAll();
  };

  const handleSavePracticeArea = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = areaEditId
      ? `/api/admin/portfolio/practice-areas/${areaEditId}`
      : '/api/admin/portfolio/practice-areas';
    const res = await authFetch(url, {
      method: areaEditId ? 'PATCH' : 'POST',
      body: JSON.stringify(areaForm),
    });
    if (!res.ok) {
      fail('Unable to save practice area.');
      return;
    }
    setAreaEditId(null);
    setAreaForm({ title: '', description: '', isPublished: true });
    notify('Practice area saved.');
    await loadAll();
  };

  const handleSaveCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (caseForm.isPublished && !caseForm.customerConsent) {
      fail('Confirm customer consent before publishing a case study.');
      return;
    }
    const url = caseEditId
      ? `/api/admin/portfolio/cases/${caseEditId}`
      : '/api/admin/portfolio/cases';
    const res = await authFetch(url, {
      method: caseEditId ? 'PATCH' : 'POST',
      body: JSON.stringify(caseForm),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      fail(err.error ?? 'Unable to save case study.');
      return;
    }
    setCaseEditId(null);
    setCaseForm({
      title: '',
      species: 'Cattle',
      presentingConcern: '',
      examinationSummary: '',
      treatmentApproach: '',
      outcome: '',
      photoUrls: [],
      caseDate: '',
      customerConsent: false,
      isPublished: false,
    });
    notify('Case study saved.');
    await loadAll();
  };

  const handleCasePhotoUpload = async (file: File) => {
    setUploading(true);
    try {
      const url = await uploadImageFile(file);
      setCaseForm((c) => ({ ...c, photoUrls: [...c.photoUrls, url].slice(0, 6) }));
      notify('Case photo uploaded.');
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveGallery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!galForm.imageUrl.trim()) {
      fail('Please upload or provide an image URL.');
      return;
    }
    const res = await authFetch('/api/admin/portfolio/gallery', {
      method: 'POST',
      body: JSON.stringify(galForm),
    });
    if (!res.ok) {
      fail('Unable to save gallery photo.');
      return;
    }
    setGalForm({
      title: '',
      category: 'examination',
      caption: '',
      imageUrl: '',
      takenDate: '',
      isPublished: true,
    });
    notify('Gallery photo saved.');
    await loadAll();
  };

  const handleGalleryUpload = async (file: File) => {
    setUploading(true);
    try {
      const url = await uploadImageFile(file);
      setGalForm((g) => ({ ...g, imageUrl: url }));
      notify('Photo uploaded. Add details and click Save Photo.');
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const sectionTabs: Array<{ id: PortfolioSection; label: string }> = [
    { id: 'profile', label: 'Profile & Portrait' },
    { id: 'education', label: 'Education' },
    { id: 'experience', label: 'Experience' },
    { id: 'practice', label: 'Practice Areas' },
    { id: 'cases', label: 'Case Portfolio' },
    { id: 'gallery', label: 'Gallery' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1.5 border-b border-sage-200 pb-3">
        {sectionTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setSection(t.id);
              setStatus(null);
              setError(null);
            }}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              section === t.id
                ? 'bg-forest-800 text-white'
                : 'bg-sage-100 text-ink-700 hover:bg-sage-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {status && (
        <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-2.5 text-sm text-forest-900">
          {status}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
          {error}
        </div>
      )}

      {section === 'profile' && (
        <form
          onSubmit={(e) => void handleSaveProfile(e)}
          className="max-w-2xl space-y-4 rounded-lg border border-sage-200 bg-white p-6"
        >
          <h3 className="font-display text-base font-semibold text-ink-900">
            Mukisa Isa — Profile & Portrait
          </h3>
          <div className="space-y-1.5">
            <Label htmlFor="pf-desig">Professional designation (once confirmed)</Label>
            <Input
              id="pf-desig"
              value={settings.doctorDesignation ?? ''}
              onChange={(e) => setSettings({ ...settings, doctorDesignation: e.target.value })}
              placeholder="Veterinary Practitioner (subject to confirmation)"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-intro">Short introduction</Label>
            <Textarea
              id="pf-intro"
              value={settings.doctorIntro ?? ''}
              onChange={(e) => setSettings({ ...settings, doctorIntro: e.target.value })}
              className="min-h-[72px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pf-bio">Biography</Label>
            <Textarea
              id="pf-bio"
              value={settings.doctorBioOverride ?? ''}
              onChange={(e) => setSettings({ ...settings, doctorBioOverride: e.target.value })}
              className="min-h-[120px]"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pf-portrait">Portrait photograph</Label>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                id="pf-portrait"
                value={settings.doctorPortraitUrl ?? ''}
                onChange={(e) => setSettings({ ...settings, doctorPortraitUrl: e.target.value })}
                placeholder="/uploads/... or https://..."
                className="flex-1 min-w-[200px]"
              />
              <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-sage-300 bg-sage-50 px-3.5 text-xs font-medium text-forest-900 hover:bg-sage-100 whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {uploading ? 'Uploading…' : 'Upload Photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handlePortraitUpload(file);
                  }}
                />
              </label>
            </div>
            {settings.doctorPortraitUrl && (
              <div className="mt-2 h-40 w-32 overflow-hidden rounded-md border border-sage-200">
                <SafeImage
                  src={settings.doctorPortraitUrl}
                  alt="Doctor portrait preview"
                  className="h-full w-full"
                />
              </div>
            )}
          </div>
          <Button type="submit">Save Profile</Button>
        </form>
      )}

      {section === 'education' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSaveEducation(e)}
            className="space-y-3 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
          >
            <h3 className="font-display text-base font-semibold text-ink-900">
              {eduEditId ? 'Edit Education Entry' : 'Add Education / Training'}
            </h3>
            <div className="space-y-1">
              <Label htmlFor="ed-type">Type</Label>
              <Select
                id="ed-type"
                value={eduForm.entryType}
                onChange={(e) =>
                  setEduForm({
                    ...eduForm,
                    entryType: e.target.value as 'education' | 'training' | 'workshop',
                  })
                }
              >
                <option value="education">Education</option>
                <option value="training">Additional Training</option>
                <option value="workshop">Workshop</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ed-inst">Institution</Label>
              <Input
                id="ed-inst"
                value={eduForm.institution}
                onChange={(e) => setEduForm({ ...eduForm, institution: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ed-qual">Confirmed qualification</Label>
              <Input
                id="ed-qual"
                value={eduForm.qualification}
                onChange={(e) => setEduForm({ ...eduForm, qualification: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ed-course">Course / Programme</Label>
              <Input
                id="ed-course"
                value={eduForm.course}
                onChange={(e) => setEduForm({ ...eduForm, course: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ed-year">Completion year</Label>
              <Input
                id="ed-year"
                value={eduForm.completionYear}
                onChange={(e) => setEduForm({ ...eduForm, completionYear: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ed-cert">Certificates</Label>
              <Input
                id="ed-cert"
                value={eduForm.certificates}
                onChange={(e) => setEduForm({ ...eduForm, certificates: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ed-notes">Notes</Label>
              <Textarea
                id="ed-notes"
                value={eduForm.notes}
                onChange={(e) => setEduForm({ ...eduForm, notes: e.target.value })}
                className="min-h-[72px]"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={eduForm.isPublished}
                onChange={(e) => setEduForm({ ...eduForm, isPublished: e.target.checked })}
              />
              Publish on portfolio
            </label>
            <div className="flex gap-2">
              <Button type="submit">{eduEditId ? 'Update' : 'Add Entry'}</Button>
              {eduEditId && (
                <Button type="button" variant="outline" onClick={() => setEduEditId(null)}>
                  Cancel
                </Button>
              )}
            </div>
          </form>

          <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
            <div className="border-b border-sage-200 px-5 py-4 font-display text-sm font-semibold">
              Education & Training ({education.length})
            </div>
            {education.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-ink-500">
                No confirmed entries added yet. Only verified Bukalasa Agricultural College is
                shown publicly.
              </p>
            ) : (
              <ul className="divide-y divide-sage-100">
                {education.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <p className="font-medium text-ink-900">{item.institution}</p>
                      <p className="text-xs text-ink-500">
                        {[item.entryType, item.qualification, item.completionYear]
                          .filter(Boolean)
                          .join(' · ')}{' '}
                        · {item.isPublished ? 'Published' : 'Draft'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          await authFetch(`/api/admin/portfolio/education/${item.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isPublished: !item.isPublished }),
                          });
                          await loadAll();
                        }}
                      >
                        {item.isPublished ? 'Unpublish' : 'Publish'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Edit entry"
                        onClick={() => {
                          setEduEditId(item.id);
                          setEduForm({
                            institution: item.institution,
                            qualification: item.qualification,
                            course: item.course,
                            completionYear: item.completionYear,
                            certificates: item.certificates,
                            entryType: item.entryType,
                            notes: item.notes,
                            isPublished: item.isPublished,
                          });
                        }}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Delete entry"
                        onClick={async () => {
                          await authFetch(`/api/admin/portfolio/education/${item.id}`, {
                            method: 'DELETE',
                          });
                          await loadAll();
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {section === 'experience' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSaveExperience(e)}
            className="space-y-3 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
          >
            <h3 className="font-display text-base font-semibold text-ink-900">
              {expEditId ? 'Edit Experience' : 'Add Professional Experience'}
            </h3>
            <div className="space-y-1">
              <Label htmlFor="ex-org">Organisation</Label>
              <Input
                id="ex-org"
                value={expForm.organization}
                onChange={(e) => setExpForm({ ...expForm, organization: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ex-title">Job title</Label>
              <Input
                id="ex-title"
                value={expForm.jobTitle}
                onChange={(e) => setExpForm({ ...expForm, jobTitle: e.target.value })}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="ex-start">Start date</Label>
                <Input
                  id="ex-start"
                  value={expForm.startDate}
                  onChange={(e) => setExpForm({ ...expForm, startDate: e.target.value })}
                  placeholder="e.g. 2021"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ex-end">End date</Label>
                <Input
                  id="ex-end"
                  value={expForm.endDate}
                  onChange={(e) => setExpForm({ ...expForm, endDate: e.target.value })}
                  disabled={expForm.isCurrent}
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-ink-700">
              <input
                type="checkbox"
                checked={expForm.isCurrent}
                onChange={(e) => setExpForm({ ...expForm, isCurrent: e.target.checked })}
              />
              Current role
            </label>
            <div className="space-y-1">
              <Label htmlFor="ex-resp">Responsibilities</Label>
              <Textarea
                id="ex-resp"
                value={expForm.responsibilities}
                onChange={(e) => setExpForm({ ...expForm, responsibilities: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ex-ach">Key achievements (optional)</Label>
              <Textarea
                id="ex-ach"
                value={expForm.achievements}
                onChange={(e) => setExpForm({ ...expForm, achievements: e.target.value })}
                className="min-h-[68px]"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={expForm.isPublished}
                onChange={(e) => setExpForm({ ...expForm, isPublished: e.target.checked })}
              />
              Publish on portfolio
            </label>
            <div className="flex gap-2">
              <Button type="submit">{expEditId ? 'Update' : 'Add Experience'}</Button>
              {expEditId && (
                <Button type="button" variant="outline" onClick={() => setExpEditId(null)}>
                  Cancel
                </Button>
              )}
            </div>
          </form>

          <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
            <div className="border-b border-sage-200 px-5 py-4 font-display text-sm font-semibold">
              Experience Entries ({experience.length})
            </div>
            {experience.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-ink-500">
                No additional employment history added yet.
              </p>
            ) : (
              <ul className="divide-y divide-sage-100">
                {experience.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <p className="font-medium text-ink-900">
                        {item.jobTitle} · {item.organization}
                      </p>
                      <p className="text-xs text-ink-500">
                        {item.isPublished ? 'Published' : 'Draft'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          await authFetch(`/api/admin/portfolio/experience/${item.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isPublished: !item.isPublished }),
                          });
                          await loadAll();
                        }}
                      >
                        {item.isPublished ? 'Unpublish' : 'Publish'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Edit experience"
                        onClick={() => {
                          setExpEditId(item.id);
                          setExpForm({
                            organization: item.organization,
                            jobTitle: item.jobTitle,
                            responsibilities: item.responsibilities,
                            startDate: item.startDate,
                            endDate: item.endDate,
                            isCurrent: item.isCurrent,
                            achievements: item.achievements,
                            isPublished: item.isPublished,
                          });
                        }}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Delete experience"
                        onClick={async () => {
                          await authFetch(`/api/admin/portfolio/experience/${item.id}`, {
                            method: 'DELETE',
                          });
                          await loadAll();
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {section === 'practice' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSavePracticeArea(e)}
            className="space-y-3 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
          >
            <h3 className="font-display text-base font-semibold text-ink-900">
              {areaEditId ? 'Edit Practice Area' : 'Add Area of Practice'}
            </h3>
            <p className="text-xs text-ink-500">
              Describe services offered through Hope Veterinary Services (not formal
              board-certified specialisations).
            </p>
            <div className="space-y-1">
              <Label htmlFor="pa-title">Title</Label>
              <Input
                id="pa-title"
                value={areaForm.title}
                onChange={(e) => setAreaForm({ ...areaForm, title: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pa-desc">Description</Label>
              <Textarea
                id="pa-desc"
                value={areaForm.description}
                onChange={(e) => setAreaForm({ ...areaForm, description: e.target.value })}
                required
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={areaForm.isPublished}
                onChange={(e) => setAreaForm({ ...areaForm, isPublished: e.target.checked })}
              />
              Publish on portfolio
            </label>
            <Button type="submit">{areaEditId ? 'Update' : 'Add Area'}</Button>
          </form>

          <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
            <div className="border-b border-sage-200 px-5 py-4 font-display text-sm font-semibold">
              Custom Practice Areas ({practiceAreas.length})
            </div>
            {practiceAreas.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-ink-500">
                Using the 9 default service areas. Add custom entries here to override them.
              </p>
            ) : (
              <ul className="divide-y divide-sage-100">
                {practiceAreas.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <p className="font-medium text-ink-900">{item.title}</p>
                      <p className="text-xs text-ink-500">
                        {item.isPublished ? 'Published' : 'Hidden'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Edit area"
                        onClick={() => {
                          setAreaEditId(item.id);
                          setAreaForm({
                            title: item.title,
                            description: item.description,
                            isPublished: item.isPublished,
                          });
                        }}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Delete area"
                        onClick={async () => {
                          await authFetch(`/api/admin/portfolio/practice-areas/${item.id}`, {
                            method: 'DELETE',
                          });
                          await loadAll();
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {section === 'cases' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSaveCase(e)}
            className="space-y-3 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
          >
            <h3 className="font-display text-base font-semibold text-ink-900">
              {caseEditId ? 'Edit Case Study' : 'Add Veterinary Case Study'}
            </h3>
            <p className="text-xs text-ink-500">
              Remove all confidential owner names and phone numbers. Customer consent is enforced
              before publishing.
            </p>
            <div className="space-y-1">
              <Label htmlFor="cs-title">Case title</Label>
              <Input
                id="cs-title"
                value={caseForm.title}
                onChange={(e) => setCaseForm({ ...caseForm, title: e.target.value })}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="cs-species">Species</Label>
                <Input
                  id="cs-species"
                  value={caseForm.species}
                  onChange={(e) => setCaseForm({ ...caseForm, species: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cs-date">Case date</Label>
                <Input
                  id="cs-date"
                  type="date"
                  value={caseForm.caseDate}
                  onChange={(e) => setCaseForm({ ...caseForm, caseDate: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-concern">Presenting concern</Label>
              <Textarea
                id="cs-concern"
                value={caseForm.presentingConcern}
                onChange={(e) => setCaseForm({ ...caseForm, presentingConcern: e.target.value })}
                required
                className="min-h-[68px]"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-exam">Examination summary</Label>
              <Textarea
                id="cs-exam"
                value={caseForm.examinationSummary}
                onChange={(e) => setCaseForm({ ...caseForm, examinationSummary: e.target.value })}
                required
                className="min-h-[68px]"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-treat">Treatment approach</Label>
              <Textarea
                id="cs-treat"
                value={caseForm.treatmentApproach}
                onChange={(e) => setCaseForm({ ...caseForm, treatmentApproach: e.target.value })}
                required
                className="min-h-[68px]"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-outcome">Outcome</Label>
              <Textarea
                id="cs-outcome"
                value={caseForm.outcome}
                onChange={(e) => setCaseForm({ ...caseForm, outcome: e.target.value })}
                required
                className="min-h-[68px]"
              />
            </div>
            <div className="space-y-2">
              <Label>Photographs ({caseForm.photoUrls.length}/6)</Label>
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-sage-300 bg-sage-50 px-3 text-xs font-medium text-forest-900 hover:bg-sage-100">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                {uploading ? 'Uploading…' : 'Upload Case Photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleCasePhotoUpload(file);
                  }}
                />
              </label>
            </div>
            <label className="flex items-start gap-2 text-xs text-ink-800">
              <input
                type="checkbox"
                checked={caseForm.customerConsent}
                onChange={(e) => setCaseForm({ ...caseForm, customerConsent: e.target.checked })}
                className="mt-0.5"
              />
              Customer consent confirmed (and owner identifiers removed)
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-800">
              <input
                type="checkbox"
                checked={caseForm.isPublished}
                disabled={!caseForm.customerConsent}
                onChange={(e) => setCaseForm({ ...caseForm, isPublished: e.target.checked })}
              />
              Publish on public portfolio
            </label>
            <Button type="submit">{caseEditId ? 'Update Case' : 'Save Case'}</Button>
          </form>

          <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
            <div className="border-b border-sage-200 px-5 py-4 font-display text-sm font-semibold">
              Case Studies ({cases.length})
            </div>
            {cases.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-ink-500">
                No case studies documented yet.
              </p>
            ) : (
              <ul className="divide-y divide-sage-100">
                {cases.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                    <div>
                      <p className="font-medium text-ink-900">{item.title}</p>
                      <p className="text-xs text-ink-500">
                        {item.species} ·{' '}
                        {item.customerConsent ? 'Consent verified' : 'Consent missing'} ·{' '}
                        {item.isPublished ? 'Published' : 'Draft'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!item.isPublished && !item.customerConsent}
                        onClick={async () => {
                          await authFetch(`/api/admin/portfolio/cases/${item.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ isPublished: !item.isPublished }),
                          });
                          await loadAll();
                        }}
                      >
                        {item.isPublished ? 'Unpublish' : 'Publish'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Edit case"
                        onClick={() => {
                          setCaseEditId(item.id);
                          setCaseForm({
                            title: item.title,
                            species: item.species,
                            presentingConcern: item.presentingConcern,
                            examinationSummary: item.examinationSummary,
                            treatmentApproach: item.treatmentApproach,
                            outcome: item.outcome,
                            photoUrls: item.photoUrls,
                            caseDate: item.caseDate,
                            customerConsent: item.customerConsent,
                            isPublished: item.isPublished,
                          });
                        }}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Delete case"
                        onClick={async () => {
                          await authFetch(`/api/admin/portfolio/cases/${item.id}`, {
                            method: 'DELETE',
                          });
                          await loadAll();
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {section === 'gallery' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSaveGallery(e)}
            className="space-y-3 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
          >
            <h3 className="font-display text-base font-semibold text-ink-900">
              Upload Gallery Photograph
            </h3>
            <div className="space-y-1">
              <Label htmlFor="gl-title">Title</Label>
              <Input
                id="gl-title"
                value={galForm.title}
                onChange={(e) => setGalForm({ ...galForm, title: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="gl-cat">Category</Label>
              <Select
                id="gl-cat"
                value={galForm.category}
                onChange={(e) =>
                  setGalForm({
                    ...galForm,
                    category: e.target.value as PortfolioGalleryRow['category'],
                  })
                }
              >
                <option value="examination">Animal Examination</option>
                <option value="consultation">Veterinary Consultation</option>
                <option value="farm_visit">Farm Visit</option>
                <option value="livestock">Livestock Healthcare</option>
                <option value="poultry">Poultry Healthcare</option>
                <option value="activity">Professional Activity</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="gl-date">Date (optional)</Label>
              <Input
                id="gl-date"
                type="date"
                value={galForm.takenDate}
                onChange={(e) => setGalForm({ ...galForm, takenDate: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="gl-cap">Caption</Label>
              <Textarea
                id="gl-cap"
                value={galForm.caption}
                onChange={(e) => setGalForm({ ...galForm, caption: e.target.value })}
                className="min-h-[68px]"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="gl-url">Image</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="gl-url"
                  value={galForm.imageUrl}
                  onChange={(e) => setGalForm({ ...galForm, imageUrl: e.target.value })}
                  placeholder="/uploads/... or https://..."
                  className="flex-1 min-w-[160px]"
                />
                <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-sage-300 bg-sage-50 px-3 text-xs font-medium text-forest-900 hover:bg-sage-100 whitespace-nowrap">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {uploading ? 'Uploading…' : 'Upload'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleGalleryUpload(file);
                    }}
                  />
                </label>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={galForm.isPublished}
                onChange={(e) => setGalForm({ ...galForm, isPublished: e.target.checked })}
              />
              Publish in gallery
            </label>
            <Button type="submit">Save Photo</Button>
          </form>

          <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
            <div className="border-b border-sage-200 px-5 py-4 font-display text-sm font-semibold">
              Uploaded Photographs ({gallery.length})
            </div>
            {gallery.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-ink-500">
                No gallery photographs uploaded yet.
              </p>
            ) : (
              <div className="grid gap-4 p-5 sm:grid-cols-2">
                {gallery.map((photo) => (
                  <div key={photo.id} className="overflow-hidden rounded-md border border-sage-200">
                    <div className="aspect-[4/3] bg-sage-100">
                      <SafeImage src={photo.imageUrl} alt={photo.title} className="h-full w-full" />
                    </div>
                    <div className="flex items-center justify-between gap-2 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink-900">{photo.title}</p>
                        <p className="text-xs text-ink-500">
                          {photo.isPublished ? 'Published' : 'Hidden'}
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={async () => {
                            await authFetch(`/api/admin/portfolio/gallery/${photo.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ isPublished: !photo.isPublished }),
                            });
                            await loadAll();
                          }}
                        >
                          {photo.isPublished ? 'Hide' : 'Show'}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Delete photo"
                          onClick={async () => {
                            await authFetch(`/api/admin/portfolio/gallery/${photo.id}`, {
                              method: 'DELETE',
                            });
                            await loadAll();
                          }}
                        >
                          <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
