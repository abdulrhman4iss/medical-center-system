// Doctors belong to a clinic: when a form has both a clinic and a doctor
// picker, choosing a clinic (باطنية، دم…) offers only that clinic's
// doctors. Before a clinic is chosen no doctor is offered (except a value
// already saved on the record being edited), so a booking can never pair a
// clinic with another clinic's doctor.
export function filterDoctorsByClinic(doctors, clinicId, keepId) {
  if (!clinicId)
    return (doctors || []).filter((d) => d.id === Number(keepId));
  return (doctors || []).filter((d) =>
    Number(d.clinic) === Number(clinicId) || d.id === Number(keepId));
}

export function doctorBelongsToClinic(doctor, clinicId) {
  return !!doctor && !!clinicId &&
    Number(doctor.clinic) === Number(clinicId);
}

export function validateClinicDoctor(endpoint, form = {}, doctors = []) {
  if (!("clinic" in form) || !("doctor" in form)) return "";
  if (!form.clinic && form.doctor)
    return "اختر العيادة أولًا ثم الطبيب المرتبط بها";
  if (form.clinic && form.doctor && doctors.length) {
    const doctor = doctors.find((d) => d.id === Number(form.doctor));
    if (doctor && !doctorBelongsToClinic(doctor, form.clinic))
      return "الطبيب المختار غير مرتبط بهذه العيادة — اختر طبيبًا من أطباء العيادة";
  }
  return "";
}
