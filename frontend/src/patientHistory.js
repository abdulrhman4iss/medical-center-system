// One patient = one primary file (code PAT-xxxx, auto) forever. Every new
// visit/order appends to that same file; a second file for the same person
// splits the history, so duplicates are blocked by national id, or by
// phone + name, or by name + birth date (Arabic spelling forgiven).
import { normalizeArabicName } from "./arabicNames.js";

export const digitsOnly = (v) => String(v ?? "")
  .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/\D/g, "");

// Phone identity: last 9 digits, so 05x / +9665x / 009665x are one person.
export const phoneKey = (v) => { const d = digitsOnly(v); return d.length >= 9 ? d.slice(-9) : d; };

export function findDuplicatePatient(patients, row) {
  const nid = digitsOnly(row?.national_id), phone = phoneKey(row?.phone);
  const name = normalizeArabicName(row?.name_ar), birth = String(row?.birth_date || "");
  for (const p of patients || []) {
    if (Number(p.id) === Number(row?.id)) continue;
    if (nid && digitsOnly(p.national_id) === nid) return { patient: p, by: "رقم الهوية" };
    if (phone && name && phoneKey(p.phone) === phone &&
        normalizeArabicName(p.name_ar) === name) return { patient: p, by: "الهاتف والاسم" };
    if (birth && name && String(p.birth_date || "") === birth &&
        normalizeArabicName(p.name_ar) === name) return { patient: p, by: "الاسم وتاريخ الميلاد" };
  }
  return null;
}

export function validatePatient(patients, row) {
  const dup = findDuplicatePatient(patients, row);
  if (!dup) return "";
  const p = dup.patient;
  return `هذا المريض مسجل أصلًا برقمه الأساسي ${p.code || ""} «${p.name_ar || ""}» ` +
    `(تطابق ${dup.by}) — لا تنشئ ملفًا ثانيًا؛ ابحث برقمه ${p.code || ""} ` +
    "وأضف الزيارة الجديدة على نفس ملفه حتى يبقى سجله واحدًا متراكمًا";
}

// Search by primary ID first: exact/prefix code, national id, phone digits.
export function patientMatchesId(patient, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return true;
  const qd = digitsOnly(q);
  if (String(patient.code || "").toLowerCase().includes(q)) return true;
  if (qd && digitsOnly(patient.national_id).includes(qd)) return true;
  if (qd.length >= 4 && digitsOnly(patient.phone).includes(qd)) return true;
  return normalizeArabicName(patient.name_ar).includes(normalizeArabicName(q));
}

const day = (r, ...keys) => { for (const k of keys) if (r?.[k]) return String(r[k]).slice(0, 10); return ""; };

// Full history timeline, newest first: visits append, never replace.
export function buildPatientTimeline(patient, data = {}) {
  const pid = Number(patient?.id), out = [];
  const mine = (rows) => (rows || []).filter((r) => Number(r.patient) === pid);
  const name = (rows, id) => (rows || []).find((r) => Number(r.id) === Number(id))?.name_ar || "";
  const bookingIds = new Set(mine(data.bookings).map((b) => Number(b.id)));
  for (const b of mine(data.bookings)) out.push({
    date: day(b, "booking_date", "created_at"), kind: "زيارة / حجز", code: b.code,
    title: [name(data.clinics, b.clinic), name(data.doctors, b.doctor)].filter(Boolean).join(" — "),
    detail: b.diagnosis || b.notes || "", status: b.status || "",
    amount: Number(b.net_amount ?? b.amount ?? 0), paid: Number(b.paid_amount || 0) });
  for (const d of (data.diagnoses || []).filter((r) =>
    Number(r.patient) === pid || bookingIds.has(Number(r.booking))))
    out.push({ date: day(d, "created_at"), kind: "تشخيص", code: d.code,
      title: d.diagnosis || d.name_ar || "", detail: d.notes || d.description || "",
      status: "", amount: 0, paid: 0 });
  const doc = (rows, kind, dateKeys, title) => {
    for (const r of mine(rows)) out.push({
      date: day(r, ...dateKeys, "created_at"), kind, code: r.code, title: title(r),
      detail: r.notes || "", status: r.status || "",
      amount: Number(r.net_amount ?? r.total_amount ?? r.price ?? 0),
      paid: Number(r.paid_amount || 0) });
  };
  doc(data["lab-requests"], "مختبر", ["request_date", "date"],
      (r) => name(data.doctors, r.doctor));
  doc(data["radiology-requests"], "أشعة", ["request_date", "date"],
      (r) => name(data["radiology-services"], r.service) || name(data.doctors, r.doctor));
  doc(data["pharmacy-invoices"], "صيدلية", ["invoice_date", "date"],
      (r) => name(data.doctors, r.doctor));
  const reqKind = { "lab-results": ["نتيجة مختبر", "lab-requests"],
                    "radiology-results": ["نتيجة أشعة", "radiology-requests"] };
  for (const [ep, [kind, reqEp]] of Object.entries(reqKind)) {
    const reqIds = new Set(mine(data[reqEp]).map((r) => Number(r.id)));
    for (const r of (data[ep] || []).filter((x) => reqIds.has(Number(x.request))))
      out.push({ date: day(r, "result_date", "created_at"), kind, code: r.code,
        title: r.result || r.value || r.name_ar || "", detail: r.notes || "",
        status: r.status || "", amount: 0, paid: 0 });
  }
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)) ||
    String(b.code || "").localeCompare(String(a.code || "")));
}

export const timelineTotals = (timeline) => ({
  visits: timeline.filter((t) => t.kind === "زيارة / حجز").length,
  amount: timeline.reduce((s, t) => s + (t.amount || 0), 0),
  paid: timeline.reduce((s, t) => s + (t.paid || 0), 0),
});
