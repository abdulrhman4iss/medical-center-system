// Patients linked to a doctor through any of his documents (bookings,
// diagnoses, lab / radiology requests, pharmacy invoices). The patient
// picker shows those first under «مرضى الدكتور» and everyone else under
// «مريض جديد عند الدكتور / كل المرضى», so a new patient is still pickable.
export function linkedPatientIds(doctorId, sources) {
  const ids = new Set();
  if (!doctorId) return ids;
  for (const rows of sources || [])
    for (const row of rows || [])
      if (Number(row?.doctor) === Number(doctorId) && row?.patient)
        ids.add(Number(row.patient));
  return ids;
}

export function groupPatients(patients, linkedIds) {
  const linked = [], others = [];
  for (const patient of patients || [])
    (linkedIds?.has(Number(patient.id)) ? linked : others).push(patient);
  return { linked, others };
}
