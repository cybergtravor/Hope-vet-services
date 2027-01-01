/**
 * @fileoverview Printable clinical document preview modal (`ClinicalDocumentModal`).
 * Formats branded Hope Veterinary Services reports, prescriptions, vaccination/deworming
 * certificates, and patient passports with QR codes using details from `BUSINESS`.
 */
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, X } from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import type {
  AnimalPatientRow,
  AnimalProfileBundle,
  ConsultationRow,
  HospitalisationRow,
  PrescriptionRow,
  VaccinationRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';

export type ClinicalDocType =
  | 'medical_report'
  | 'consultation_report'
  | 'prescription'
  | 'vaccination_certificate'
  | 'treatment_summary'
  | 'discharge_report';

interface ClinicalDocumentModalProps {
  docType: ClinicalDocType;
  animal: AnimalPatientRow;
  ownerName?: string | null;
  ownerPhone?: string | null;
  ownerLocation?: string | null;
  farmName?: string | null;
  profileBundle?: AnimalProfileBundle | null;
  consultation?: ConsultationRow | null;
  prescription?: PrescriptionRow | null;
  vaccination?: VaccinationRow | null;
  hospitalisation?: HospitalisationRow | null;
  onClose: () => void;
}

const DOC_TITLES: Record<ClinicalDocType, string> = {
  medical_report: 'Animal Medical Report',
  consultation_report: 'Veterinary Consultation Report',
  prescription: 'Veterinary Prescription',
  vaccination_certificate: 'Vaccination Certificate',
  treatment_summary: 'Treatment Summary',
  discharge_report: 'Hospitalisation Discharge Report',
};

export function ClinicalDocumentModal({
  docType,
  animal,
  ownerName,
  ownerPhone,
  ownerLocation,
  farmName,
  profileBundle,
  consultation,
  prescription,
  vaccination,
  hospitalisation,
  onClose,
}: ClinicalDocumentModalProps) {
  const [qrUrl, setQrUrl] = useState<string>('');

  useEffect(() => {
    const code = animal.animalCode || `HVS-${animal.id}`;
    QRCode.toDataURL(`HVS:${code}|${animal.tagOrName}|${animal.species}`, {
      width: 140,
      margin: 1,
      color: { dark: '#1B4332', light: '#FFFFFF' },
    })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [animal.animalCode, animal.id, animal.tagOrName, animal.species]);

  const issuedDate = new Date().toLocaleDateString('en-UG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/50 p-4 sm:p-6 print:static print:bg-white print:p-0">
      <div className="w-full max-w-3xl rounded-lg border border-sage-200 bg-white shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
        {/* Controls (hidden when printing) */}
        <div className="flex items-center justify-between border-b border-sage-200 px-6 py-3 print:hidden">
          <span className="text-xs font-semibold text-ink-700">
            Printable Document — {DOC_TITLES[docType]}
          </span>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={handlePrint}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print / Save PDF
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label="Close">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* Printable Document Body */}
        <article className="space-y-6 p-8 text-ink-900 print:p-6">
          <header className="flex items-start justify-between gap-6 border-b-2 border-forest-800 pb-5">
            <div className="space-y-1">
              <h1 className="font-display text-2xl font-bold tracking-tight text-forest-900">
                {BUSINESS.name}
              </h1>
              <p className="text-xs text-ink-700">{BUSINESS.location}</p>
              <p className="text-xs font-mono text-ink-700 tabular-nums">
                Tel: {BUSINESS.phones.map((p) => p.display).join(' / ')}
              </p>
              <p className="text-xs text-ink-600">
                Veterinary Practitioner: {BUSINESS.doctor.name}
              </p>
            </div>
            <div className="flex flex-col items-end gap-2">
              {qrUrl && (
                <img
                  src={qrUrl}
                  alt={`QR code for ${animal.tagOrName}`}
                  className="h-20 w-20 rounded border border-sage-200 p-1"
                />
              )}
              <span className="font-mono text-[11px] font-semibold text-forest-900 tabular-nums">
                {animal.animalCode || `ID #${animal.id}`}
              </span>
            </div>
          </header>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl font-bold text-ink-900">
              {DOC_TITLES[docType]}
            </h2>
            <p className="text-xs text-ink-500">Issued: {issuedDate}</p>
          </div>

          {/* Patient & Owner Summary Grid */}
          <section className="grid gap-3 rounded-md border border-sage-200 bg-sage-50/50 p-4 text-xs sm:grid-cols-3">
            <div>
              <p className="text-ink-500">Patient Name / Tag</p>
              <p className="font-semibold text-ink-900">{animal.tagOrName}</p>
            </div>
            <div>
              <p className="text-ink-500">Species / Breed</p>
              <p className="font-semibold text-ink-900">
                {animal.species}
                {animal.breed ? ` · ${animal.breed}` : ''}
              </p>
            </div>
            <div>
              <p className="text-ink-500">Sex / Weight</p>
              <p className="font-semibold capitalize text-ink-900">
                {animal.sex.replace('_', ' ')}
                {animal.weightKg ? ` · ${animal.weightKg} kg` : ''}
              </p>
            </div>
            <div>
              <p className="text-ink-500">Owner</p>
              <p className="font-semibold text-ink-900">
                {ownerName || animal.customerName || '—'}
              </p>
            </div>
            <div>
              <p className="text-ink-500">Owner Contact</p>
              <p className="font-mono font-semibold text-ink-900 tabular-nums">
                {ownerPhone || animal.customerPhone || '—'}
              </p>
            </div>
            <div>
              <p className="text-ink-500">DOB / Est. Age</p>
              <p className="font-semibold text-ink-900">
                {animal.dateOfBirth || animal.estimatedAge || '—'}
              </p>
            </div>
            {(ownerLocation || profileBundle?.owner?.location) && (
              <div className="sm:col-span-2">
                <p className="text-ink-500">Owner Location / Address</p>
                <p className="font-semibold text-ink-900">
                  {ownerLocation || profileBundle?.owner?.location}
                </p>
              </div>
            )}
            {(farmName || animal.farmName || profileBundle?.farm?.farmName) && (
              <div>
                <p className="text-ink-500">Farm / Premises</p>
                <p className="font-semibold text-ink-900">
                  {farmName || animal.farmName || profileBundle?.farm?.farmName}
                </p>
              </div>
            )}
          </section>

          {(animal.allergies || animal.medicalWarnings) && (
            <section className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              {animal.allergies && (
                <p><strong>ALLERGIES:</strong> {animal.allergies}</p>
              )}
              {animal.medicalWarnings && (
                <p><strong>IMPORTANT MEDICAL WARNINGS:</strong> {animal.medicalWarnings}</p>
              )}
            </section>
          )}

          {/* Document-specific content */}
          {docType === 'medical_report' && profileBundle && (
            <div className="space-y-4 text-xs leading-relaxed">
              {animal.medicalHistorySummary && (
                <div>
                  <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                    Baseline Medical History
                  </h3>
                  <p className="mt-1.5 text-ink-800">{animal.medicalHistorySummary}</p>
                </div>
              )}

              <div>
                <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                  Clinical Consultations ({profileBundle.consultations.length})
                </h3>
                {profileBundle.consultations.length === 0 ? (
                  <p className="mt-2 text-ink-500">No consultations recorded.</p>
                ) : (
                  <div className="mt-2 space-y-2.5">
                    {profileBundle.consultations.slice(0, 12).map((c) => (
                      <div key={c.id} className="rounded border border-sage-100 p-3 space-y-1">
                        <div className="flex flex-wrap justify-between gap-2 font-semibold">
                          <span>{c.visitDate} — {c.presentingComplaint}</span>
                          <span className="capitalize text-forest-800">{c.status}</span>
                        </div>
                        {c.symptoms && <p><strong>Symptoms:</strong> {c.symptoms}</p>}
                        {(c.temperatureC || c.pulseBpm || c.respiratoryRateRpm || c.weightKg) && (
                          <p className="font-mono text-[11px] text-ink-600">
                            Vitals:{' '}
                            {[c.temperatureC && `Temp ${c.temperatureC}°C`, c.pulseBpm && `Pulse ${c.pulseBpm} bpm`, c.respiratoryRateRpm && `Resp ${c.respiratoryRateRpm} rpm`, c.weightKg && `Weight ${c.weightKg} kg`]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                        {c.clinicalFindings && <p><strong>Findings:</strong> {c.clinicalFindings}</p>}
                        {c.diagnosis && <p><strong>Diagnosis:</strong> {c.diagnosis}</p>}
                        {c.treatmentPlan && <p><strong>Treatment:</strong> {c.treatmentPlan}</p>}
                        {(c.signedByName || c.attendingVetName) && (
                          <p className="text-[11px] text-ink-500">Veterinarian: {c.signedByName || c.attendingVetName}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {profileBundle.prescriptions.length > 0 && (
                <div>
                  <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                    Prescriptions ({profileBundle.prescriptions.length})
                  </h3>
                  <table className="mt-2 w-full border border-sage-200 text-left text-[11px]">
                    <thead className="bg-sage-50">
                      <tr>
                        <th className="p-2">Date</th>
                        <th className="p-2">Medication</th>
                        <th className="p-2">Dosage / Route</th>
                        <th className="p-2">Freq / Duration</th>
                        <th className="p-2">Prescriber</th>
                        <th className="p-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-sage-100">
                      {profileBundle.prescriptions.slice(0, 15).map((rx) => (
                        <tr key={rx.id}>
                          <td className="p-2 font-mono">{rx.prescriptionDate || rx.createdAt.slice(0, 10)}</td>
                          <td className="p-2 font-medium">{rx.medicationName}{rx.withdrawalPeriod ? ` (WD: ${rx.withdrawalPeriod})` : ''}</td>
                          <td className="p-2">{rx.dosage}{rx.route ? ` · ${rx.route}` : ''}</td>
                          <td className="p-2">{rx.frequency} · {rx.duration}</td>
                          <td className="p-2">{rx.prescribedByName || '—'}</td>
                          <td className="p-2 capitalize">{rx.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                    Vaccinations ({profileBundle.vaccinations.length})
                  </h3>
                  {profileBundle.vaccinations.length === 0 ? (
                    <p className="mt-1.5 text-ink-500">None recorded.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1 text-[11px]">
                      {profileBundle.vaccinations.slice(0, 8).map((v) => (
                        <li key={v.id}>
                          <span className="font-mono">{v.dateAdministered}</span> — <strong>{v.vaccineName}</strong>
                          {v.nextDueDate ? ` (Next: ${v.nextDueDate})` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                    Deworming ({profileBundle.dewormings.length})
                  </h3>
                  {profileBundle.dewormings.length === 0 ? (
                    <p className="mt-1.5 text-ink-500">None recorded.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-1 text-[11px]">
                      {profileBundle.dewormings.slice(0, 8).map((d) => (
                        <li key={d.id}>
                          <span className="font-mono">{d.dateAdministered}</span> — <strong>{d.productName}</strong>
                          {d.nextDueDate ? ` (Next: ${d.nextDueDate})` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {(profileBundle.labOrders.length > 0 || profileBundle.surgeries.length > 0) && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                      Laboratory Results ({profileBundle.labOrders.length})
                    </h3>
                    <ul className="mt-1.5 space-y-1 text-[11px]">
                      {profileBundle.labOrders.slice(0, 8).map((l) => (
                        <li key={l.id}>
                          <strong>{l.testType}</strong> ({l.orderedDate}): {l.resultSummary || l.status}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                      Surgeries ({profileBundle.surgeries.length})
                    </h3>
                    <ul className="mt-1.5 space-y-1 text-[11px]">
                      {profileBundle.surgeries.slice(0, 8).map((s) => (
                        <li key={s.id}>
                          <span className="font-mono">{s.surgeryDate}</span> — <strong>{s.procedureName}</strong> ({s.status})
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {animal.notes && (
                <div>
                  <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                    Additional Clinical Notes
                  </h3>
                  <p className="mt-1.5 text-ink-800">{animal.notes}</p>
                </div>
              )}
            </div>
          )}

          {docType === 'consultation_report' && consultation && (
            <div className="space-y-3 text-xs leading-relaxed">
              <div className="flex flex-wrap justify-between gap-2">
                <p><strong>Visit Date:</strong> {consultation.visitDate} · <strong>Status:</strong> <span className="capitalize">{consultation.status}</span></p>
                <p><strong>Veterinarian Responsible:</strong> {consultation.signedByName || consultation.attendingVetName || BUSINESS.doctor.name}</p>
              </div>
              <p><strong>Presenting Complaint:</strong> {consultation.presentingComplaint}</p>
              {consultation.symptoms && <p><strong>Symptoms:</strong> {consultation.symptoms}</p>}
              {consultation.medicalHistory && <p><strong>Medical History:</strong> {consultation.medicalHistory}</p>}
              <div className="grid grid-cols-2 gap-3 rounded border border-sage-200 p-3 sm:grid-cols-4">
                <div><span className="text-ink-500">Temp (°C)</span><p className="font-mono font-semibold tabular-nums">{consultation.temperatureC || '—'}</p></div>
                <div><span className="text-ink-500">Pulse (bpm)</span><p className="font-mono font-semibold tabular-nums">{consultation.pulseBpm || '—'}</p></div>
                <div><span className="text-ink-500">Resp. (rpm)</span><p className="font-mono font-semibold tabular-nums">{consultation.respiratoryRateRpm || '—'}</p></div>
                <div><span className="text-ink-500">Weight (kg)</span><p className="font-mono font-semibold tabular-nums">{consultation.weightKg || '—'}</p></div>
              </div>
              {consultation.clinicalFindings && <p><strong>Clinical Examination Findings:</strong> {consultation.clinicalFindings}</p>}
              {consultation.otherObservations && <p><strong>Clinical Observations:</strong> {consultation.otherObservations}</p>}
              {consultation.diagnosis && <p><strong>Diagnosis:</strong> {consultation.diagnosis}</p>}
              {consultation.treatmentPlan && <p><strong>Treatment Plan:</strong> {consultation.treatmentPlan}</p>}
              {consultation.followUpDate && (
                <p><strong>Follow-Up Date:</strong> {consultation.followUpDate} {consultation.followUpRecommendations ? `— ${consultation.followUpRecommendations}` : ''}</p>
              )}
              {consultation.doctorNotes && <p><strong>Veterinary Notes:</strong> {consultation.doctorNotes}</p>}
              {consultation.signedAt && (
                <p className="text-[11px] text-forest-800">
                  Signed by {consultation.signedByName || BUSINESS.doctor.name} on{' '}
                  {new Date(consultation.signedAt).toLocaleString('en-UG')}.
                </p>
              )}
            </div>
          )}

          {docType === 'prescription' && prescription && (
            <div className="space-y-4 text-xs">
              <div className="rounded-md border border-sage-200 p-4 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-display text-lg font-bold text-forest-900">
                    Rx #{prescription.id}: {prescription.medicationName}
                    {prescription.strength ? ` (${prescription.strength})` : ''}
                  </p>
                  <span className="font-mono text-[11px] text-ink-600">
                    Rx Date: {prescription.prescriptionDate || prescription.createdAt.slice(0, 10)}
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 pt-1">
                  <p><strong>Dosage:</strong> {prescription.dosage}</p>
                  <p><strong>Route of Administration:</strong> {prescription.route || 'As directed'}</p>
                  <p><strong>Frequency:</strong> {prescription.frequency}</p>
                  <p><strong>Duration:</strong> {prescription.duration}</p>
                  <p><strong>Quantity:</strong> {prescription.quantity}</p>
                  <p><strong>Status:</strong> <span className="capitalize">{prescription.status}</span></p>
                  <p><strong>Prescribing Veterinarian:</strong> {prescription.prescribedByName || BUSINESS.doctor.name}</p>
                  <p>
                    <strong>Vet Authorisation:</strong>{' '}
                    {prescription.requiresVetAuth
                      ? prescription.authorizedAt
                        ? `Authorised by ${prescription.authorizedByName || 'Veterinarian'}`
                        : 'Pending Veterinarian Authorisation'
                      : 'Standard'}
                  </p>
                </div>
                {prescription.withdrawalPeriod && (
                  <p className="pt-1 text-amber-900">
                    <strong>Withdrawal Period:</strong> {prescription.withdrawalPeriod}
                  </p>
                )}
                {prescription.instructions && (
                  <p className="pt-1"><strong>Special Instructions:</strong> {prescription.instructions}</p>
                )}
                {prescription.dispensedAt && (
                  <p className="rounded bg-sage-50 p-2 text-[11px] text-ink-700">
                    <strong>Dispensed:</strong> {new Date(prescription.dispensedAt).toLocaleString('en-UG')}
                    {prescription.dispensedByName ? ` by ${prescription.dispensedByName}` : ''}
                    {prescription.batchNumber ? ` · Batch ${prescription.batchNumber}` : ''}
                  </p>
                )}
                {prescription.amendmentReason && (
                  <p className="rounded bg-sage-50 p-2 text-ink-700">
                    <strong>Amendment of Rx #{prescription.parentPrescriptionId}:</strong>{' '}
                    {prescription.amendmentReason}
                  </p>
                )}
              </div>
              <p className="text-[11px] text-ink-500">
                Administer only as directed by an authorised veterinary professional. Store securely away from children and livestock feeds.
              </p>
            </div>
          )}

          {docType === 'vaccination_certificate' && vaccination && (
            <div className="space-y-3 rounded-md border border-sage-200 p-5 text-xs">
              <p className="text-sm font-semibold text-forest-900">
                This certifies that the animal identified above received the following vaccination:
              </p>
              <div className="grid gap-3 sm:grid-cols-2 pt-2">
                <p><strong>Vaccine Name:</strong> {vaccination.vaccineName}</p>
                <p><strong>Batch Number:</strong> {vaccination.batchNumber || '—'}</p>
                <p><strong>Date Administered:</strong> {vaccination.dateAdministered}</p>
                <p><strong>Next Booster Due:</strong> {vaccination.nextDueDate || 'As advised'}</p>
                <p><strong>Administered By:</strong> {vaccination.administeredByName || BUSINESS.doctor.name}</p>
              </div>
              {vaccination.notes && <p className="pt-2"><strong>Notes:</strong> {vaccination.notes}</p>}
            </div>
          )}

          {docType === 'treatment_summary' && profileBundle && (
            <div className="space-y-4 text-xs">
              {profileBundle.consultations.length > 0 && (
                <div>
                  <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                    Diagnoses &amp; Treatment Plans
                  </h3>
                  <div className="mt-2 space-y-2">
                    {profileBundle.consultations.slice(0, 8).map((c) => (
                      <div key={c.id} className="rounded border border-sage-100 p-2.5">
                        <p className="font-semibold">
                          <span className="font-mono">{c.visitDate}</span> — {c.diagnosis || c.presentingComplaint}
                        </p>
                        {c.treatmentPlan && <p className="text-ink-700 mt-0.5">{c.treatmentPlan}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                  Active &amp; Historical Prescriptions
                </h3>
                {profileBundle.prescriptions.length === 0 ? (
                  <p className="mt-1.5 text-ink-500">No prescriptions recorded.</p>
                ) : (
                  <table className="mt-2 w-full border border-sage-200 text-left text-[11px]">
                    <thead className="bg-sage-50">
                      <tr>
                        <th className="p-2">Date</th>
                        <th className="p-2">Medication</th>
                        <th className="p-2">Dose / Route</th>
                        <th className="p-2">Frequency</th>
                        <th className="p-2">Duration</th>
                        <th className="p-2">Prescriber</th>
                        <th className="p-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-sage-100">
                      {profileBundle.prescriptions.map((rx) => (
                        <tr key={rx.id}>
                          <td className="p-2 font-mono">{rx.prescriptionDate || rx.createdAt.slice(0, 10)}</td>
                          <td className="p-2 font-medium">{rx.medicationName}</td>
                          <td className="p-2">{rx.dosage} {rx.route ? `(${rx.route})` : ''}</td>
                          <td className="p-2">{rx.frequency}</td>
                          <td className="p-2">{rx.duration}</td>
                          <td className="p-2">{rx.prescribedByName || '—'}</td>
                          <td className="p-2 capitalize">{rx.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {profileBundle.followUpVisits.filter((f) => f.status === 'scheduled').length > 0 && (
                <div>
                  <h3 className="font-display text-sm font-bold text-forest-900 border-b border-sage-200 pb-1">
                    Scheduled Follow-up Visits
                  </h3>
                  <ul className="mt-1.5 space-y-1 text-[11px]">
                    {profileBundle.followUpVisits
                      .filter((f) => f.status === 'scheduled')
                      .map((f) => (
                        <li key={f.id}>
                          <span className="font-mono font-semibold">{f.dueDate}</span> — {f.reason}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {docType === 'discharge_report' && hospitalisation && (
            <div className="space-y-3 rounded-md border border-sage-200 p-5 text-xs leading-relaxed">
              <div className="grid gap-2 sm:grid-cols-2">
                <p><strong>Ward / Cage:</strong> {hospitalisation.wardOrCage}</p>
                <p><strong>Admission Date:</strong> {hospitalisation.admissionDate}</p>
                <p><strong>Discharge Date:</strong> {hospitalisation.dischargeDate || issuedDate}</p>
                <p><strong>Discharged By:</strong> {hospitalisation.dischargedByName || BUSINESS.doctor.name}</p>
              </div>
              <p><strong>Reason for Admission:</strong> {hospitalisation.reason}</p>
              {hospitalisation.monitoringNotes && (
                <p><strong>Inpatient Monitoring Summary:</strong> {hospitalisation.monitoringNotes}</p>
              )}
              {hospitalisation.treatmentSummary && (
                <p><strong>Treatment Summary:</strong> {hospitalisation.treatmentSummary}</p>
              )}
              {hospitalisation.dischargeInstructions && (
                <p className="rounded bg-sage-50 p-3">
                  <strong>Home Care &amp; Discharge Instructions:</strong>{' '}
                  {hospitalisation.dischargeInstructions}
                </p>
              )}
            </div>
          )}

          {/* Footer Signature */}
          <footer className="grid gap-6 border-t border-sage-200 pt-6 text-xs sm:grid-cols-2">
            <div>
              <p className="text-ink-500">Authorised Veterinary Signature</p>
              <div className="mt-8 border-b border-ink-400" />
              <p className="mt-1 font-semibold text-ink-900">
                {prescription?.prescribedByName ||
                  consultation?.signedByName ||
                  consultation?.attendingVetName ||
                  vaccination?.administeredByName ||
                  BUSINESS.doctor.name}
              </p>
              <p className="text-[11px] text-ink-500">{BUSINESS.name}</p>
            </div>
            <div className="flex flex-col justify-end text-right text-[11px] text-ink-500">
              <p>Keep this record for follow-up clinic visits.</p>
              <p>On-call &amp; emergencies: {BUSINESS.phones[0].display}</p>
            </div>
          </footer>
        </article>
      </div>
    </div>
  );
}
