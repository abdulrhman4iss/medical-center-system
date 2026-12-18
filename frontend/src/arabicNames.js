// Arabic name matching that forgives the spellings users actually mix up:
// ة/ه (باطنية/باطنيه), hamza forms (أإآ/ا، ؤ/و، ئ/ي), ى/ي, diacritics,
// tatweel, extra spaces, punctuation, Arabic-Indic digits, and a leading
// ال (الباطنية/باطنية). Used so a clinic typed with ة still matches the
// doctors linked to the same clinic typed with ه, and so the same clinic
// cannot be created twice under two spellings.
export function normalizeArabicName(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.startsWith("ال") ? w.slice(2) : w))
    .join(" ");
}

export const sameArabicName = (a, b) => {
  const na = normalizeArabicName(a), nb = normalizeArabicName(b);
  return !!na && na === nb;
};

// Existing clinic whose name matches under normalization (any spelling).
export function findDuplicateClinic(clinics, name, excludeId) {
  return (clinics || []).find((c) =>
    c.id !== Number(excludeId) && sameArabicName(c.name_ar, name)) || null;
}

export function validateClinicName(clinics, name, excludeId) {
  const dup = findDuplicateClinic(clinics, name, excludeId);
  return dup
    ? `توجد عيادة بنفس الاسم «${dup.name_ar}» (${dup.code || ""}) — ` +
      "اخترها من القائمة بدل إنشاء عيادة مكررة بكتابة مختلفة"
    : "";
}

// Same user mistake, other catalogs: a lab test / medicine group / radiology
// service typed with ة vs ه (or hamza variants) must not become a second
// catalog entry splitting prices and history. People (patients, doctors,
// customers) are deliberately NOT blocked — two people can share a name.
// Medicines are scoped by concentration + dosage form, warehouses by
// branch, insurance groups by company, so legitimate same-name rows pass.
const DUPLICATE_GUARDS = {
  clinics: { field: "name_ar", label: "عيادة" },
  "lab-groups": { field: "name_ar", label: "مجموعة فحوصات" },
  "lab-tests": { field: "name_ar", label: "فحص" },
  "medicine-groups": { field: "name_ar", label: "مجموعة علاجات" },
  "medicine-categories": { field: "name_ar", label: "تصنيف علاجات" },
  medicines: { field: "name_ar", label: "علاج",
    scope: ["concentration", "dosage_form"] },
  "radiology-services": { field: "name_ar", label: "خدمة أشعة" },
  "insurance-companies": { field: "name_ar", label: "شركة تأمين" },
  "insurance-groups": { field: "name", label: "جهة تأمين", scope: ["company"] },
  branches: { field: "name", label: "فرع" },
  warehouses: { field: "name", label: "مخزن", scope: ["branch"] },
  items: { field: "name_ar", label: "صنف" },
};

export function validateDuplicateName(endpoint, rows, row) {
  const guard = DUPLICATE_GUARDS[endpoint];
  if (!guard || !row) return "";
  const name = row[guard.field];
  if (!normalizeArabicName(name)) return "";
  const dup = (rows || []).find((r) =>
    r.id !== Number(row.id) &&
    sameArabicName(r[guard.field], name) &&
    (guard.scope || []).every((f) =>
      sameArabicName(r[f], row[f]) ||
      String(r[f] ?? "") === String(row[f] ?? "")));
  return dup
    ? `توجد ${guard.label} بنفس الاسم «${dup[guard.field]}»` +
      `${dup.code ? ` (${dup.code})` : ""} — ` +
      "اخترها من القائمة بدل إنشاء واحدة مكررة بكتابة مختلفة"
    : "";
}
