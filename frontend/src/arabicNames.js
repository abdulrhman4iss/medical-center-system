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
