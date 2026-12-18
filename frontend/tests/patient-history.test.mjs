import assert from "node:assert";
import { findDuplicatePatient, validatePatient, patientMatchesId,
  buildPatientTimeline, timelineTotals } from "../src/patientHistory.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const patients = [{ id: 1, code: "PAT-0001", name_ar: "أحمد سالم الحداد",
  national_id: "1234567890", phone: "0555123456", birth_date: "1988-05-14" },
  { id: 2, code: "PAT-0002", name_ar: "أحمد سالم الحداد", phone: "0555999888",
    birth_date: "1990-01-01" }];
ok(findDuplicatePatient(patients, { national_id: "١٢٣٤٥٦٧٨٩٠" })?.by === "رقم الهوية", "nid arabic digits");
ok(findDuplicatePatient(patients, { name_ar: "احمد سالم الحداد", phone: "+966555123456" }), "phone+name intl");
ok(findDuplicatePatient(patients, { name_ar: "أحمد سالم الحداد", birth_date: "1988-05-14" }), "name+birth");
ok(!findDuplicatePatient(patients, { id: 1, national_id: "1234567890" }), "self edit passes");
ok(!findDuplicatePatient(patients, { name_ar: "أحمد سالم الحداد", phone: "0555000111", birth_date: "2000-01-01" }), "same name different person passes");
ok(validatePatient(patients, { national_id: "1234567890" }).includes("PAT-0001"), "msg shows primary id");
ok(patientMatchesId(patients[0], "PAT-0001"), "search code");
ok(patientMatchesId(patients[0], "pat-00"), "search code prefix");
ok(patientMatchesId(patients[0], "١٢٣٤٥٦"), "search nid arabic");
ok(patientMatchesId(patients[0], "555123"), "search phone");
ok(patientMatchesId(patients[0], "الحداد"), "search name");
ok(!patientMatchesId(patients[0], "PAT-9999"), "no false match");
const data = {
  bookings: [{ id: 10, patient: 1, code: "BKG-0010", booking_date: "2026-12-01", clinic: 1, doctor: 1, net_amount: 5000, paid_amount: 5000, status: "استكمال" },
             { id: 11, patient: 1, code: "BKG-0011", booking_date: "2026-12-18", clinic: 1, doctor: 1, net_amount: 5000, paid_amount: 1000, status: "عند الطبيب" },
             { id: 12, patient: 2, code: "BKG-0012", booking_date: "2026-12-19", net_amount: 1 }],
  clinics: [{ id: 1, name_ar: "باطنية" }], doctors: [{ id: 1, name_ar: "د. عيسى" }],
  diagnoses: [{ id: 5, patient: 1, booking: 10, code: "DIA-0005", diagnosis: "نقص فيتامين د", created_at: "2026-12-01" }],
  "lab-requests": [{ id: 20, patient: 1, code: "LREQ-0020", request_date: "2026-12-18", doctor: 1, net_amount: 3000, paid_amount: 3000, status: "نُفّذ" }],
  "lab-results": [{ id: 30, request: 20, result: "طبيعي", result_date: "2026-12-18" }],
  "radiology-requests": [], "radiology-results": [],
  "pharmacy-invoices": [{ id: 40, patient: 1, code: "PHINV-0040", invoice_date: "2026-12-18", doctor: 1, net_amount: 500, paid_amount: 500, status: "مصروفة" }],
};
const tl = buildPatientTimeline(patients[0], data);
ok(tl.length === 6, `timeline appends all, got ${tl.length}`);
ok(tl[0].date === "2026-12-18" && tl.at(-1).date === "2026-12-01", "newest first");
ok(!tl.some((t) => t.code === "BKG-0012"), "other patient excluded");
ok(tl.some((t) => t.kind === "تشخيص" && t.title.includes("فيتامين")), "diagnosis in history");
ok(tl.some((t) => t.kind === "نتيجة مختبر"), "lab result in history");
const tot = timelineTotals(tl);
ok(tot.visits === 2 && tot.amount === 13500 && tot.paid === 9500, "totals");
console.log(`patient-history ${n}/${n}`);
