// Doctors belong to a clinic: when a form has both a clinic and a doctor
// picker, choosing a clinic (باطنية، دم…) offers only that clinic's
// doctors. Before a clinic is chosen no doctor is offered (except a value
// already saved on the record being edited), so a booking can never pair a
// clinic with another clinic's doctor.
import { sameArabicName } from "./arabicNames.js";

// Clinic ids that are the same clinic under another spelling
// (باطنية/باطنيه): doctors linked to any of them belong here too, so an
// old duplicate clinic record never hides its doctors.
export function equivalentClinicIds(clinics, clinicId) {
  const selected = (clinics || []).find((c) => c.id === Number(clinicId));
  if (!selected) return clinicId ? [Number(clinicId)] : [];
  return (clinics || [])
    .filter((c) => c.id === selected.id ||
      sameArabicName(c.name_ar, selected.name_ar))
    .map((c) => c.id);
}

export function filterDoctorsByClinic(doctors, clinicId, keepId, clinics) {
  if (!clinicId)
    return (doctors || []).filter((d) => d.id === Number(keepId));
  const ids = equivalentClinicIds(clinics, clinicId);
  return (doctors || []).filter((d) =>
    ids.includes(Number(d.clinic)) || d.id === Number(keepId));
}

export function doctorBelongsToClinic(doctor, clinicId, clinics) {
  return !!doctor && !!clinicId &&
    equivalentClinicIds(clinics, clinicId).includes(Number(doctor.clinic));
}

export function validateClinicDoctor(endpoint, form = {}, doctors = [], clinics = []) {
  if (!("clinic" in form) || !("doctor" in form)) return "";
  if (!form.clinic && form.doctor)
    return "اختر العيادة أولًا ثم الطبيب المرتبط بها";
  if (form.clinic && form.doctor && doctors.length) {
    const doctor = doctors.find((d) => d.id === Number(form.doctor));
    if (doctor && !doctorBelongsToClinic(doctor, form.clinic, clinics))
      return "الطبيب المختار غير مرتبط بهذه العيادة — اختر طبيبًا من أطباء العيادة";
  }
  return "";
}
