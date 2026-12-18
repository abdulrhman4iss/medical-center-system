import assert from "node:assert/strict";
import { normalizeArabicName, sameArabicName, findDuplicateClinic,
  validateClinicName } from "../src/arabicNames.js";
import { filterDoctorsByClinic, validateClinicDoctor }
  from "../src/clinicDoctors.js";

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

check("ة/ه same clinic", () =>
  assert.equal(sameArabicName("باطنية", "باطنيه"), true));
check("leading ال forgiven", () =>
  assert.equal(sameArabicName("الباطنية", "باطنيه"), true));
check("hamza forms forgiven", () => {
  assert.equal(sameArabicName("أطفال", "اطفال"), true);
  assert.equal(sameArabicName("إسعاف", "اسعاف"), true);
  assert.equal(sameArabicName("آلام", "الام"), true);
});
check("ى/ي and diacritics/tatweel/spaces", () => {
  assert.equal(sameArabicName("مستشفى", "مستشفي"), true);
  assert.equal(sameArabicName("بَاطِنِيَّة", "باطنيه"), true);
  assert.equal(sameArabicName("باطنيــة  ", " باطنيه"), true);
});
check("different clinics stay different", () => {
  assert.equal(sameArabicName("باطنية", "دم"), false);
  assert.equal(sameArabicName("أطفال", "نساء"), false);
  assert.equal(normalizeArabicName(""), "");
});

const clinics = [
  { id: 1, code: "CLN-0001", name_ar: "باطنيه" },
  { id: 2, code: "CLN-0002", name_ar: "طب الأطفال" },
  { id: 3, code: "CLN-0003", name_ar: "باطنية" }, // old duplicate spelling
];
check("duplicate clinic by ة spelling found", () =>
  assert.equal(findDuplicateClinic(clinics, "باطنية")?.id, 1));
check("duplicate rejected with Arabic message naming existing", () =>
  assert.match(validateClinicName(clinics, "الباطنية"),
    /توجد عيادة بنفس الاسم «باطنيه»/));
check("editing itself is not a duplicate", () =>
  assert.equal(validateClinicName([clinics[0]], "باطنية", 1), ""));
check("new clinic name passes", () =>
  assert.equal(validateClinicName(clinics, "أسنان"), ""));

const doctors = [
  { id: 1, name_ar: "طبيب الباطنية", clinic: 1 },
  { id: 2, name_ar: "طبيب أطفال", clinic: 2 },
];
check("selecting ة-spelled duplicate still shows ه-spelled doctors", () =>
  assert.deepEqual(
    filterDoctorsByClinic(doctors, 3, null, clinics).map((d) => d.id), [1]));
check("booking pair across spellings passes validation", () =>
  assert.equal(validateClinicDoctor("bookings",
    { clinic: 3, doctor: 1 }, doctors, clinics), ""));
check("real mismatch still rejected", () =>
  assert.match(validateClinicDoctor("bookings",
    { clinic: 2, doctor: 1 }, doctors, clinics), /غير مرتبط/));

console.log(`arabic-names: ${passed}/${passed} passed`);
