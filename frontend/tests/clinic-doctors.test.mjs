import assert from "node:assert/strict";
import { filterDoctorsByClinic, doctorBelongsToClinic,
  validateClinicDoctor } from "../src/clinicDoctors.js";

const doctors = [
  { id: 1, name_ar: "طبيب باطنية", clinic: 10 },
  { id: 2, name_ar: "طبيبة باطنية", clinic: 10 },
  { id: 3, name_ar: "طبيب دم", clinic: 20 },
  { id: 4, name_ar: "بلا عيادة", clinic: null },
];
let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

check("باطنية shows only internal-medicine doctors", () =>
  assert.deepEqual(filterDoctorsByClinic(doctors, 10).map((d) => d.id), [1, 2]));
check("دم shows only blood doctors", () =>
  assert.deepEqual(filterDoctorsByClinic(doctors, 20).map((d) => d.id), [3]));
check("no clinic chosen offers no doctor", () =>
  assert.deepEqual(filterDoctorsByClinic(doctors, null), []));
check("saved doctor stays visible while editing", () =>
  assert.deepEqual(filterDoctorsByClinic(doctors, null, 3).map((d) => d.id), [3]));
check("string clinic id from select still filters", () =>
  assert.deepEqual(filterDoctorsByClinic(doctors, "10").map((d) => d.id), [1, 2]));
check("doctor without clinic never offered under a clinic", () =>
  assert.ok(!filterDoctorsByClinic(doctors, 10).some((d) => d.id === 4)));
check("belongs check", () => {
  assert.equal(doctorBelongsToClinic(doctors[0], 10), true);
  assert.equal(doctorBelongsToClinic(doctors[0], 20), false);
  assert.equal(doctorBelongsToClinic(null, 10), false);
});
check("mismatched pair rejected with Arabic message", () =>
  assert.match(validateClinicDoctor("bookings",
    { clinic: 20, doctor: 1 }, doctors), /غير مرتبط بهذه العيادة/));
check("matched pair passes", () =>
  assert.equal(validateClinicDoctor("bookings",
    { clinic: 10, doctor: 1 }, doctors), ""));
check("doctor without clinic rejected", () =>
  assert.match(validateClinicDoctor("bookings",
    { clinic: null, doctor: 1 }, doctors), /اختر العيادة أولًا/));
check("forms without clinic are untouched", () =>
  assert.equal(validateClinicDoctor("lab-requests",
    { doctor: 1 }, doctors), ""));

console.log(`clinic-doctors: ${passed}/${passed} passed`);
