import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ENTITIES, GROUPS } from "./entities.js";
import { CHART_SEED } from "./seedData.js";
import { AUTO_JOURNAL_DOCS, planAutoJournal, syncAutoJournal,
  removeAutoJournal } from "./autoJournal.js";
import { visibleField, cleanPaymentBody, validatePayment,
  filterInsuredPersons, filterPaymentMethods } from "./paymentFields.js";
import { MEDICINE_UNITS, unitPrice, medicinePrices, lineStockPackets,
  formatStock, validateMedicineStructure } from "./medicineUnits.js";
import { linkedPatientIds, groupPatients } from "./doctorPatients.js";
import { filterDoctorsByClinic, doctorBelongsToClinic,
  validateClinicDoctor } from "./clinicDoctors.js";
import { validateDuplicateName } from "./arabicNames.js";
import { validatePatient, patientMatchesId, buildPatientTimeline,
  timelineTotals } from "./patientHistory.js";
import { PENDING_PAYMENT, ORDER_ENDPOINTS, awaitingPayment, buildQueues,
  bookingStatusAfterOrder, canDoctorOrder, confirmPaymentPatch, docNet,
  orderPrefill, patientDue, paymentConfirmed, validateWorkflow }
  from "./workflow.js";

const API = import.meta.env.VITE_API_URL || "http://localhost:8000/api";
// Supabase (PostgreSQL) is used when both env vars are present, e.g. on
// Vercel: VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY. Without them the
// Django API is tried, then the full system falls back to local storage.
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

// Complete system data: API when backend is available; otherwise the full
// system runs on persistent browser storage with the same screens and CRUD.
const DB_KEY = "mc-system-v1";
// Level-6 leaves auto-journal posting relies on (mirrored in
// supabase/schema.sql seeds): department revenue, wallet, patient
// receivable, inventory, supplier payable.
const AUTO_SEED_ACCOUNTS = [
  [100, "4110101001", "إيرادات الحجوزات والعيادات — رصيد", "4110101", 6],
  [101, "4110101002", "إيرادات المختبر والتحاليل — رصيد", "4110101", 6],
  [102, "4110101003", "إيرادات الصيدلية — رصيد", "4110101", 6],
  [103, "4110101004", "إيرادات الأشعة — رصيد", "4110101", 6],
  [104, "1250101001", "ذمم مرضى وعملاء — مستحقات", "1250101", 6],
  [105, "1210101002", "المحافظ الإلكترونية — جوالي", "1210101", 6],
  [106, "123", "المخزون", "12", 3],
  [107, "12301", "مخزون الأدوية والأصناف", "123", 4],
  [108, "1230101", "مخزون الصيدلية والأصناف", "12301", 5],
  [109, "1230101001", "مخزون الصيدلية والأصناف — رصيد", "1230101", 6],
  [110, "2220102", "الموردون", "22201", 5],
  [111, "2220102001", "ذمم موردين — مستحقات", "2220102", 6]];
let localMode = false;
let localDbCache = null;
function seedDb() {
  const db = {};
  for (const ep of Object.keys(ENTITIES)) db[ep] = [];
  db["chart-accounts"] = CHART_SEED.map((r) => ({ ...r }));
  // Level-6 leaf sub-accounts so opening balances sit only on level 6.
  const leaf = (id, code, name, parentCode, level = 6) => { const parent = db["chart-accounts"].find((a) => a.code === parentCode);
    return { id, code, name, parent: parent?.id ?? null, nature: parent?.nature || "مدين", level, is_active: true }; };
  if (!db["chart-accounts"].some((a) => a.code === "1210101001")) {
    db["chart-accounts"].push(leaf(99, "1220101", "حسابات البنوك", "12201", 5));
    db["chart-accounts"].push(
      leaf(96, "1210101001", "الصندوق الرئيسي — رصيد", "1210101"),
      leaf(97, "1220101001", "البنوك — رصيد", "1220101"),
      leaf(98, "2110101001", "رأس المال — رصيد", "2110101")); }
  db["currencies"] = [
    { id: 1, code: "YER", name_ar: "ريال يمني", name_en: "Yemeni Rial", exchange_rate: 1, is_active: true },
    { id: 2, code: "SAR", name_ar: "ريال سعودي", name_en: "Saudi Riyal", exchange_rate: 1, is_active: true },
    { id: 3, code: "USD", name_ar: "دولار أمريكي", name_en: "US Dollar", exchange_rate: 1, is_active: true }];
  db["fiscal-years"] = [{ id: 1, code: "2026", name: "2026", start_date: "2026-01-01", end_date: "2026-12-31", is_closed: false, is_active: true }];
  const byCode = (c) => db["chart-accounts"].find((a) => a.code === c)?.id ?? null;
  db["payment-methods"] = [
    { id: 1, code: "1", name: "صندوق", method_type: "صندوق", account: byCode("1210101001"), user: null, is_active: true },
    { id: 2, code: "2", name: "جوالي", method_type: "محفظة", account: null, user: null, is_active: true },
    { id: 3, code: "3", name: "بنك الكريمي", method_type: "بنك", account: byCode("1220101001"), user: null, is_active: true }];
  db["users"] = [{ id: 1, username: "admin", first_name: "مدير", last_name: "النظام", email: "", is_staff: true, is_active: true }];
  // أرصدة افتتاحية نموذجية متوازنة لكل عملة — قابلة للتعديل من الشاشة.
  const bal = (id, code, currency, debit, credit) => ({ id, account: byCode(code),
    fiscal_year: 1, currency, debit, credit, note: "رصيد افتتاحي نموذجي — عدّله من هنا" });
  db["account-balances"] = [
    bal(1,"1210101001",1,5000000,0), bal(2,"1220101001",1,15000000,0), bal(3,"2110101001",1,0,20000000),
    bal(4,"1210101001",2,20000,0), bal(5,"1220101001",2,80000,0), bal(6,"2110101001",2,0,100000),
    bal(7,"1210101001",3,5000,0), bal(8,"1220101001",3,20000,0), bal(9,"2110101001",3,0,25000)];
  // حركات نموذجية مترابطة: حجز + مختبر/تحاليل + صيدلية، ولكل حركة قيد
  // مرحّل مصدره المستند، فيظهر أثرها في الأستاذ والميزانية العمومية.
  for (const [id, code, name, parentCode, level] of AUTO_SEED_ACCOUNTS)
    db["chart-accounts"].push(leaf(id, code, name, parentCode, level));
  db["payment-methods"][1].account = byCode("1210101002"); // جوالي
  db.clinics = [{ id: 1, code: "CLN-0001", name_ar: "باطنية (نموذجي)", name_en: "Internal Medicine", price: 5000, is_active: true }];
  db.doctors = [{ id: 1, code: "DOC-0001", name_ar: "طبيب نموذجي", name_en: "Sample Doctor", specialty: "باطنية", clinic: 1, is_active: true }];
  db.patients = [{ id: 1, code: "PAT-0001", name_ar: "مريض نموذجي", name_en: "Sample Patient", patient_type: "فردي", is_active: true }];
  db.bookings = [
    { id: 1, code: "BKG-0001", booking_date: "2026-12-16", booking_time: "10:00", clinic: 1, doctor: 1, patient: 1, payment_method: 1, payment_type: "نقدًا", entry_number: 1, amount: 5000, discount: 0, insurance_pay_rate: 0, net_amount: 5000, status: "استكمال", payment_confirmed: true, initial_diagnosis: "حركة نموذجية — باطنية", is_active: true },
    { id: 2, code: "BKG-0002", booking_date: "2026-12-16", booking_time: "11:00", clinic: 1, doctor: 1, patient: 1, payment_method: 1, payment_type: "نقدًا", entry_number: 2, amount: 5000, discount: 500, insurance_pay_rate: 0, net_amount: 4500, status: "استكمال", payment_confirmed: true, initial_diagnosis: "حركة نموذجية — مراجعة", is_active: true }];
  db["lab-groups"] = [{ id: 1, code: "LGR-0001", name_ar: "تحاليل الدم (نموذجي)", name_en: "Blood Tests", group_type: "مختبر", is_active: true }];
  db["lab-tests"] = [
    { id: 1, code: "LAB-0001", barcode: "LAB-BC-0001", name_ar: "صورة دم كاملة", name_en: "CBC", price: 3000, sample_type: "دم", normal_range: "حسب العمر والجنس", group: 1, is_active: true },
    { id: 2, code: "LAB-0002", barcode: "LAB-BC-0002", name_ar: "سكر صائم", name_en: "FBS", price: 1500, sample_type: "دم", normal_range: "70-99 mg/dL", group: 1, is_active: true }];
  db["lab-requests"] = [{ id: 1, code: "LREQ-0001", booking: 1, request_date: "2026-12-16", doctor: 1, patient: 1, payment_type: "نقدًا", total_amount: 4500, discount: 0, insurance_pay_rate: 0, net_amount: 4500, paid_amount: 4500, payment_confirmed: true, status: "نُفّذ", is_active: true }];
  db["lab-request-items"] = [
    { id: 1, request: 1, test: 1, barcode: "LAB-BC-0001", quantity: 1, price: 3000 },
    { id: 2, request: 1, test: 2, barcode: "LAB-BC-0002", quantity: 1, price: 1500 }];
  db["booking-items"] = [
    { id: 1, booking: 1, clinic: 1, quantity: 1, price: 5000 },
    { id: 2, booking: 2, clinic: 1, quantity: 1, price: 5000 }];
  db["radiology-request-items"] = [];
  db["lab-results"] = [
    { id: 1, request: 1, test: 1, result: "نتيجة نموذجية — ضمن الطبيعي", normal_range: "حسب العمر والجنس", executed_doctor: 1, result_date: "2026-12-16" },
    { id: 2, request: 1, test: 2, result: "95 mg/dL (نموذجي)", normal_range: "70-99 mg/dL", executed_doctor: 1, result_date: "2026-12-16" }];
  db["medicine-groups"] = [{ id: 1, code: "MGR-0001", name_ar: "مسكنات (نموذجي)", name_en: "Painkillers", group_type: "أدوية", is_active: true }];
  db["medicine-categories"] = [{ id: 1, code: "MCAT-0001", name_ar: "أقراص", name_en: "Tablets", is_active: true }];
  db.medicines = [{ id: 1, code: "MED-0001", barcode: "MED-BC-0001", group: 1, category: 1, name_ar: "انفيناك", name_en: "Infinac", dosage_form: "أقراص", concentration: "50mg", packets_per_carton: 10, strips_per_packet: 2, pills_per_strip: 10, purchase_price: 500, sale_price: 750, quantity: 20, supplier: null, is_active: true }];
  db["pharmacy-invoices"] = [
    { id: 1, code: "PHINV-0001", invoice_date: "2026-12-16", doctor: 1, patient: 1, payment_type: "نقدًا", total_amount: 750, discount: 0, insurance_pay_rate: 0, net_amount: 750, paid_amount: 750, payment_confirmed: true, status: "مصروفة", is_active: true },
    { id: 2, code: "PHINV-0002", invoice_date: "2026-12-16", doctor: 1, patient: 1, payment_type: "نقدًا", total_amount: 1500, discount: 0, insurance_pay_rate: 0, net_amount: 1500, paid_amount: 1500, payment_confirmed: true, status: "مصروفة", is_active: true }];
  db["pharmacy-invoice-items"] = [
    { id: 1, invoice: 1, medicine: 1, barcode: "MED-BC-0001", quantity: 1, unit: "باكت", sale_price: 750 },
    { id: 2, invoice: 2, medicine: 1, barcode: "MED-BC-0001", quantity: 2, unit: "باكت", sale_price: 750 }];
  // سيناريو عماد الكامل (نموذجي): المتحدة للتأمين + مجموعة + مؤمّن عليه،
  // مختبر وأشعة وصيدلية نقدًا وتأمينًا 80%، ولكل حركة قيد مرحّل متتبع.
  db["insurance-companies"] = [{ id: 1, code: "2220101001", name_ar: "المتحدة للتأمين",
    name_en: "Al-Muttahida Insurance", account: byCode("2220101001"),
    interest_rate: 0, credit_allowance_rate: 80, credit_limit: 100000, is_active: true }];
  db["insurance-groups"] = [{ id: 1, code: "IGR-0001", company: 1,
    name: "مجموعة عماد (نموذجية)", credit_allowance_rate: 80,
    credit_limit: 50000, is_active: true }];
  db["insured-persons"] = [{ id: 1, code: "IPR-0001", group: 1,
    name: "عماد — مؤمّن عليه (نموذجي)", card_number: "CARD-0001", account: byCode("2220101001"),
    insurance_rate: 80, company_rate: 20, relation: "موظف",
    credit_allowance_rate: 80, credit_limit: 20000, is_active: true }];
  db.patients.push({ id: 2, code: "PAT-0002", name_ar: "عماد (مريض تأمين نموذجي)",
    name_en: "Emad (sample insured)", patient_type: "تأمين",
    insured_person: 1, insurance_card_number: "CARD-0001", is_active: true });
  db["lab-requests"].push({ id: 2, code: "LREQ-0002", booking: 1, request_date: "2026-12-16",
    doctor: 1, patient: 2, payment_type: "تأمين", insurance_company: 1, insured_person: 1, insurance_card_number: "CARD-0001",
    payment_method: 1, total_amount: 4500, discount: 0, insurance_pay_rate: 80,
    net_amount: 4500, paid_amount: 900, payment_confirmed: true, status: "نُفّذ",
    notes: "سيناريو عماد — تأمين المتحدة 80%", is_active: true });
  db["lab-request-items"].push(
    { id: 3, request: 2, test: 1, barcode: "LAB-BC-0001", quantity: 1, price: 3000 },
    { id: 4, request: 2, test: 2, barcode: "LAB-BC-0002", quantity: 1, price: 1500 });
  db["lab-results"].push(
    { id: 3, request: 2, test: 1, result: "نتيجة نموذجية — ضمن الطبيعي",
      normal_range: "حسب العمر والجنس", executed_doctor: 1, result_date: "2026-12-16" },
    { id: 4, request: 2, test: 2, result: "98 mg/dL (نموذجي)",
      normal_range: "70-99 mg/dL", executed_doctor: 1, result_date: "2026-12-16" });
  db["radiology-services"] = [{ id: 1, code: "RAD-0001", name_ar: "أشعة صدر (نموذجية)",
    name_en: "Chest X-Ray", device_type: "X-Ray", price: 10000, is_active: true }];
  db["radiology-requests"] = [{ id: 1, code: "RREQ-0001", booking: 1, request_date: "2026-12-16",
    doctor: 1, patient: 2, service: 1, price: 10000, payment_type: "تأمين",
    discount: 0, net_amount: 10000, paid_amount: 2000, remaining_amount: 8000,
    payment_confirmed: true, status: "نُفّذ", insurance_company: 1, insured_person: 1, insurance_card_number: "CARD-0001", payment_method: 1,
    insurance_pay_rate: 80, notes: "سيناريو عماد — تأمين المتحدة 80%", is_active: true }];
  db["radiology-request-items"] = [{ id: 1, request: 1, service: 1, quantity: 1, price: 10000 }];
  db["radiology-results"] = [{ id: 1, request: 1,
    result: "نتيجة أشعة نموذجية — لا ملاحظات", executed_doctor: 1,
    result_date: "2026-12-16" }];
  db["pharmacy-invoices"].push({ id: 3, code: "PHINV-0003", booking: 1, invoice_date: "2026-12-16",
    doctor: 1, patient: 2, payment_type: "تأمين", insurance_company: 1, insured_person: 1, insurance_card_number: "CARD-0001",
    payment_method: 1, total_amount: 1500, discount: 0, insurance_pay_rate: 80,
    net_amount: 1500, paid_amount: 300, payment_confirmed: true, status: "مصروفة",
    notes: "سيناريو عماد — تأمين المتحدة 80%", is_active: true });
  db["pharmacy-invoice-items"].push(
    { id: 3, invoice: 3, medicine: 1, barcode: "MED-BC-0001", quantity: 2, unit: "باكت", sale_price: 750 });
  const cashId = byCode("1210101001");
  const je = (id, desc, type, srcId, revenueCode, amount) => ({
    entry: { id, code: `JE-${String(id).padStart(4, "0")}`, entry_date: "2026-12-16",
      description: `${desc} [مصدر ${SOURCE_TYPES[type]}#${srcId}]`, source_type: type,
      source_id: srcId, currency: 1, is_posted: true,
      reference: `JE-${String(id).padStart(4, "0")}`, is_active: true },
    lines: [
      { id: id * 2 - 1, entry: id, account: cashId, debit: amount, credit: 0, note: "صندوق — حركة نموذجية" },
      { id: id * 2, entry: id, account: byCode(revenueCode), debit: 0, credit: amount, note: desc }] });
  const jeSplit = (id, desc, type, srcId, revenueCode, cash, insurance) => ({
    entry: { id, code: `JE-${String(id).padStart(4, "0")}`, entry_date: "2026-12-16",
      description: `${desc} [مصدر ${SOURCE_TYPES[type]}#${srcId}]`, source_type: type,
      source_id: srcId, currency: 1, is_posted: true,
      reference: `JE-${String(id).padStart(4, "0")}`, is_active: true },
    lines: [
      { id: id * 3 - 2, entry: id, account: cashId, debit: cash, credit: 0, note: "حصة المريض نقدًا" },
      { id: id * 3 - 1, entry: id, account: byCode("2220101001"), debit: insurance, credit: 0, note: "حصة المتحدة للتأمين 80%" },
      { id: id * 3, entry: id, account: byCode(revenueCode), debit: 0, credit: cash + insurance, note: desc }] });
  const sampleEntries = [
    je(1, "إيراد حجز نموذجي BKG-0001", "حجز واستقبال", 1, "4110101001", 5000),
    je(2, "إيراد حجز نموذجي BKG-0002", "حجز واستقبال", 2, "4110101001", 4500),
    je(3, "إيراد مختبر وتحاليل نموذجي LREQ-0001", "طلب مختبر", 1, "4110101002", 4500),
    je(4, "إيراد صيدلية نموذجي PHINV-0001", "فاتورة صيدلية", 1, "4110101003", 750),
    je(5, "إيراد صيدلية نموذجي PHINV-0002", "فاتورة صيدلية", 2, "4110101003", 1500),
    jeSplit(6, "مختبر عماد تأمين المتحدة LREQ-0002", "طلب مختبر", 2, "4110101002", 900, 3600),
    jeSplit(7, "أشعة عماد تأمين المتحدة RREQ-0001", "طلب أشعة", 1, "4110101004", 2000, 8000),
    jeSplit(8, "صيدلية عماد تأمين المتحدة PHINV-0003", "فاتورة صيدلية", 3, "4110101003", 300, 1200)];
  db["journal-entries"] = sampleEntries.map((x) => x.entry);
  db["journal-lines"] = sampleEntries.flatMap((x) => x.lines);
  return db;

}
function loadDb() {
  if (localDbCache) return localDbCache;
  try {
    const raw = localStorage.getItem(DB_KEY) || localStorage.getItem("mc-demo-v1");
    if (raw) {
      const db = JSON.parse(raw), seed = seedDb();
      for (const ep of Object.keys(ENTITIES)) db[ep] ||= [];
      if (!db["chart-accounts"].length) db["chart-accounts"] = seed["chart-accounts"];
      if (!db.currencies.length) db.currencies = seed.currencies;
      if (!db["fiscal-years"].length) db["fiscal-years"] = seed["fiscal-years"];
      if (!db["payment-methods"].length) db["payment-methods"] = seed["payment-methods"];
      if (!db.users.length) db.users = seed.users;
      if (!db["account-balances"].length) db["account-balances"] = seed["account-balances"];
      for (const [, code, name, parentCode, level] of AUTO_SEED_ACCOUNTS) {
        if (db["chart-accounts"].some((a) => a.code === code)) continue;
        const parent = db["chart-accounts"].find((a) => a.code === parentCode);
        db["chart-accounts"].push({ id: Math.max(0,
          ...db["chart-accounts"].map((a) => a.id)) + 1, code, name,
          parent: parent?.id ?? null, nature: parent?.nature || "مدين",
          level, is_active: true });
      }
      localStorage.setItem(DB_KEY, JSON.stringify(db));
      localDbCache = db;
      return db;
    }
  } catch {}
  const db = seedDb(); localStorage.setItem(DB_KEY, JSON.stringify(db)); localDbCache = db; return db;
}
const saveDb = (db) => { localDbCache = db; localStorage.setItem(DB_KEY, JSON.stringify(db)); };
// Arabic-tolerant search: hamza/taa-marbuta/alef-maqsura/diacritics/case.
const norm = (v) => String(v ?? "").toLowerCase()
  .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
  .replace(/[ً-ٰٟـ]/g, "").replace(/[إأآ]/g, "ا")
  .replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي");
const matches = (row, nq) => !nq || norm(JSON.stringify(row)).includes(nq);
// ---- Auto-generated codes/numbers (never typed by the user) ----
const AUTO_NAMES = new Set(["code","barcode","invoice_no","entry_number","reference","program_name","net_amount","remaining_amount","level","user_number"]);
const PREFIX = {"journal-entries":"JE","payment-methods":"PAY","currencies":"CUR","fiscal-years":"FY","customers":"CUS","insurance-companies":"INS","insurance-groups":"IGR","insured-persons":"IPR","suppliers":"SUP","branches":"BR","warehouses":"WH","items":"ITM","purchase-invoices":"PINV","permissions":"PER","clinics":"CLN","doctors":"DOC","patients":"PAT","bookings":"BKG","diagnoses":"DIA","radiology-services":"RAD","radiology-requests":"RREQ","lab-groups":"LGR","lab-tests":"LAB","lab-requests":"LREQ","medicine-groups":"MGR","medicine-categories":"MCAT","medicines":"MED","pharmacy-invoices":"PHINV"};
function nextSeq(rows, field, prefix) {
  let max = 0;
  for (const r of rows || []) { const m = String(r[field] ?? "").match(/(\d+)\s*$/); if (m) max = Math.max(max, Number(m[1])); }
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}
const SEG_WIDTH = {2:1, 3:1, 4:2, 5:2, 6:3};
function nextChartCode(rows, parent) {
  if (!parent) { const roots = rows.filter((r) => !r.parent).map((r) => Number(r.code) || 0);
    return String(Math.max(0, ...roots) + 1); }
  const level = (parent.level || 1) + 1, width = SEG_WIDTH[level] || 2;
  const siblings = rows.filter((r) => Number(r.parent) === Number(parent.id));
  let max = 0;
  for (const r of siblings) { const suffix = String(r.code).slice(String(parent.code).length);
    if (/^\d+$/.test(suffix)) max = Math.max(max, Number(suffix)); }
  return String(parent.code) + String(max + 1).padStart(width, "0");
}
function sortChart(rows) {
  const byParent = new Map(), ids = new Set(rows.map((r) => r.id));
  for (const r of rows) { const k = r.parent && ids.has(r.parent) ? r.parent : null;
    if (!byParent.has(k)) byParent.set(k, []); byParent.get(k).push(r); }
  const cmp = (a, b) => String(a.code).length - String(b.code).length || String(a.code).localeCompare(String(b.code), "en", {numeric:true});
  const out = [], seen = new Set();
  const walk = (parent) => { for (const r of (byParent.get(parent) || []).sort(cmp)) {
    if (seen.has(r.id)) continue; seen.add(r.id); out.push(r); walk(r.id); } };
  walk(null);
  for (const r of [...rows].sort(cmp)) if (!seen.has(r.id)) out.push(r);
  return out;
}
const orderedRows = (endpoint, rows) => endpoint === "chart-accounts" ? sortChart(rows) : rows;
function enrich(db, endpoint, row) {
  const out = { ...row };
  if (endpoint === "users") out.user_number = row.id;
  for (const [name, , type, extra] of ENTITIES[endpoint]?.fields || []) {
    if (type === "relation" && row[name] != null) {
      const target = (db[extra] || []).find((r) => r.id === row[name]);
      if (target) out[`${name}_label`] = labelOf(target);
    }
  }
  if (endpoint === "chart-accounts" && row.parent != null) {
    const parent = db["chart-accounts"].find((r) => r.id === row.parent);
    out.level = parent ? (parent.level || 1) + 1 : row.level || 1;
  }
  return out;
}
function localPrepare(db, endpoint, row) {
  delete row.password; // never stored in browser storage
  const num = (k) => Number(row[k] || 0);
  for (const [name, label, type] of ENTITIES[endpoint].fields) {
    if (type === "number" && row[name] !== "" && row[name] != null) {
      if (!Number.isFinite(Number(row[name]))) throw new Error(`${label}: أدخل رقمًا صحيحًا`);
      if (Number(row[name]) < 0) throw new Error(`${label}: لا يقبل قيمة سالبة`);
      if (name !== "exchange_rate" && /(rate|percent)/.test(name) && Number(row[name]) > 100)
        throw new Error(`${label}: النسبة بين 0 و100`);
    }
  }
  if (["account-balances", "journal-lines"].includes(endpoint) &&
      num("debit") > 0 && num("credit") > 0)
    throw new Error("لا يمكن أن يكون المدين والدائن معًا أكبر من صفر");
  if (endpoint === "account-balances") {
    const account = db["chart-accounts"].find((r) => r.id === Number(row.account));
    if (!account || Number(account.level) !== 6)
      throw new Error("الأرصدة تُدخل فقط على حسابات المستوى السادس (الحسابات الفرعية الأخيرة)");
  }
  if (endpoint === "chart-accounts") {
    const parent = db["chart-accounts"].find((r) => r.id === Number(row.parent));
    if (parent && Number(parent.level) >= 6)
      throw new Error("لا يمكن الإضافة تحت حساب من المستوى السادس — هو آخر مستوى");
    row.level = parent ? (parent.level || 1) + 1 : 1;
    if (row.__new) { row.code = nextChartCode(db["chart-accounts"], parent || null);
      if (parent && !row.nature) row.nature = parent.nature; }
  }
  if (["customers", "insurance-companies"].includes(endpoint) && row.account) {
    const account = db["chart-accounts"].find((r) => r.id === Number(row.account));
    if (account) row.code = account.code;
  } else if (row.__new && ENTITIES[endpoint].fields.some(([n]) => n === "code")) {
    row.code = endpoint === "fiscal-years" && row.name ? String(row.name).trim()
      : nextSeq(db[endpoint], "code", PREFIX[endpoint] || "REC");
  }
  if (row.__new && ["items","lab-tests","medicines"].includes(endpoint))
    row.barcode = nextSeq(db[endpoint], "barcode", {items:"ITM-BC","lab-tests":"LAB-BC",medicines:"MED-BC"}[endpoint]);
  if (row.__new && endpoint === "purchase-invoices") row.invoice_no = row.code;
  if (row.__new && endpoint === "journal-entries") row.reference = row.code;
  if (row.__new && endpoint === "permissions") row.program_name = row.code.toLowerCase().replaceAll("-", "_");
  if (row.__new && endpoint === "bookings")
    row.entry_number = db.bookings.filter((r) => r.booking_date === row.booking_date).length + 1;
  if (endpoint === "lab-request-items" && row.test)
    row.barcode = db["lab-tests"].find((r) => r.id === Number(row.test))?.barcode || row.barcode || "";
  if (endpoint === "pharmacy-invoice-items" && row.medicine)
    row.barcode = db.medicines.find((r) => r.id === Number(row.medicine))?.barcode || row.barcode || "";
  if (endpoint === "bookings")
    row.net_amount = Math.max(0, num("amount") - num("discount"));
  if (["lab-requests", "pharmacy-invoices"].includes(endpoint))
    row.net_amount = Math.max(0, num("total_amount") - num("discount"));
  if (endpoint === "radiology-requests") {
    row.net_amount = Math.max(0, num("price") - num("discount"));
    row.remaining_amount = Math.max(0, row.net_amount - num("paid_amount")); }
  if (endpoint === "purchase-invoices")
    row.net_amount = Math.max(0, num("total_amount") - num("discount") + num("tax"));
  if (endpoint === "currencies" && !(num("exchange_rate") > 0))
    throw new Error("سعر الصرف يجب أن يكون أكبر من صفر");
  if ("discount" in row && num("discount") > Math.max(num("amount"), num("total_amount"), num("price")) + num("tax"))
    throw new Error("الخصم أكبر من إجمالي الفاتورة");
  if ("paid_amount" in row && row.net_amount != null && num("paid_amount") > Number(row.net_amount) + 0.005)
    throw new Error("المدفوع أكبر من صافي الفاتورة");
  Object.assign(row, cleanPaymentBody(endpoint, row));
  const payError = validatePayment(endpoint, row);
  if (payError) throw new Error(payError);
  const dupError = validateDuplicateName(endpoint, db[endpoint] || [], row);
  if (dupError) throw new Error(dupError);
  if (endpoint === "patients") {
    const patientError = validatePatient(db.patients || [], row);
    if (patientError) throw new Error(patientError);
  }
  const clinicError = validateClinicDoctor(endpoint, row, db.doctors || [],
    db.clinics || []);
  if (clinicError) throw new Error(clinicError);
  if (["pharmacy-invoice-items", "purchase-invoice-items"].includes(endpoint) &&
      !(num("quantity") > 0))
    throw new Error("كمية بند الفاتورة يجب أن تكون أكبر من صفر");
  if (endpoint === "medicines") {
    const structureError = validateMedicineStructure(row);
    if (structureError) throw new Error(structureError);
  }
  if (endpoint === "pharmacy-invoice-items" && !row.unit) row.unit = "باكت";
  return row;
}
const totalsByCurrency = (balances, currencies) => {
  const byId = new Map((currencies || []).map((c) => [c.id, c.code || c.name_ar]));
  const out = {};
  for (const r of balances) {
    const code = byId.get(r.currency) || `#${r.currency}`;
    out[code] ||= { debit: 0, credit: 0 };
    out[code].debit += Number(r.debit || 0);
    out[code].credit += Number(r.credit || 0);
  }
  return out;
};

// ---- Inventory movement (local mode mirrors Supabase triggers/Django) ----
// Dispensed pharmacy invoice: medicines -= qty. Active purchase invoice:
// items += qty. Edit/delete/return/cancel/deactivate reverse the old effect
// exactly; stock never goes negative.
const INVENTORY_ITEMS = {
  "pharmacy-invoice-items": { header: "pharmacy-invoices", product: "medicines",
    productKey: "medicine", sign: -1,
    counted: (h) => Boolean(h) && h.is_active !== false &&
      (!String(h?.status || "").trim() || String(h.status).trim() === "مصروفة") },
  "purchase-invoice-items": { header: "purchase-invoices", product: "items",
    productKey: "item", sign: 1, counted: (h) => Boolean(h) && h.is_active !== false },
};
const INVENTORY_HEADERS = Object.fromEntries(Object.entries(INVENTORY_ITEMS)
  .map(([child, cfg]) => [cfg.header, { ...cfg, child }]));
function localInventoryDeltas(db, endpoint, oldRow, newRow) {
  const deltas = new Map();
  const add = (product, id, delta) => {
    if (!id || !delta) return;
    const key = `${product}:${id}`;
    deltas.set(key, (deltas.get(key) || 0) + delta);
  };
  const itemCfg = INVENTORY_ITEMS[endpoint];
  // Pharmacy lines sell by كرتون/باكت/شريط/حبة/نص حبة; stock is packets.
  const stockQty = (row) => endpoint === "pharmacy-invoice-items"
    ? lineStockPackets((db.medicines || [])
        .find((m) => m.id === Number(row?.medicine)), row?.quantity, row?.unit)
    : Number(row?.quantity || 0);
  if (itemCfg) {
    const parent = (row) => (db[itemCfg.header] || [])
      .find((r) => r.id === Number(row?.invoice));
    if (oldRow && itemCfg.counted(parent(oldRow)))
      add(itemCfg.product, Number(oldRow[itemCfg.productKey]),
          -itemCfg.sign * stockQty(oldRow));
    if (newRow && itemCfg.counted(parent(newRow)))
      add(itemCfg.product, Number(newRow[itemCfg.productKey]),
          itemCfg.sign * stockQty(newRow));
    return deltas;
  }
  const headerCfg = INVENTORY_HEADERS[endpoint];
  if (headerCfg && oldRow &&
      headerCfg.counted(oldRow) !== headerCfg.counted(newRow)) {
    const factor = headerCfg.counted(newRow) ? headerCfg.sign : -headerCfg.sign;
    for (const line of db[headerCfg.child] || [])
      if (Number(line.invoice) === Number(oldRow.id))
        add(headerCfg.product, Number(line[headerCfg.productKey]),
            factor * (headerCfg.child === "pharmacy-invoice-items"
              ? lineStockPackets((db.medicines || [])
                  .find((m) => m.id === Number(line.medicine)),
                  line.quantity, line.unit)
              : Number(line.quantity || 0)));
  }
  return deltas;
}
function applyLocalInventory(db, deltas) {
  const planned = [];
  for (const [key, delta] of deltas) {
    if (!delta) continue;
    const [product, idText] = key.split(":");
    const row = (db[product] || []).find((r) => r.id === Number(idText));
    if (!row) throw new Error("الصنف المرتبط بالمخزون غير موجود");
    const available = Number(row.quantity || 0);
    if (available + delta < -0.000001) {
      if (product === "medicines" && delta < 0)
        throw new Error(`المخزون لا يكفي لصرف «${row.name_ar}»: المتاح ${available} والمطلوب ${-delta}`);
      throw new Error(`لا يمكن إرجاع حركة «${row.name_ar}» لأن المخزون سيصبح سالبًا (المتاح ${available}، الإرجاع ${-delta})`);
    }
    planned.push([row, available + delta]);
  }
  for (const [row, quantity] of planned) row.quantity = quantity;
}
function localRequest(path, options = {}) {
  const db = loadDb();
  const [pathname, query = ""] = path.split("?");
  const parts = pathname.split("/").filter(Boolean);
  const method = options.method || "GET";
  if (parts[0] === "dashboard") {
    const balances = db["account-balances"] || [];
    return {
      chart_accounts: db["chart-accounts"].length,
      chart_levels: Math.max(0, ...db["chart-accounts"].map((a) => a.level || 1)),
      account_balances: balances.length,
      balances_by_currency: totalsByCurrency(balances, db.currencies),
      customers: db.customers.length, insurance_companies: db["insurance-companies"].length,
      patients: db.patients.length, bookings: db.bookings.length,
      doctors: db.doctors.length, medicines: db.medicines.length };
  }
  const endpoint = parts[0], id = parts[1] ? Number(parts[1]) : null;
  if (!ENTITIES[endpoint]) throw new Error("غير موجود");
  db[endpoint] ||= [];
  if (method === "GET") {
    const search = new URLSearchParams(query).get("search") || "";
    let rows = orderedRows(endpoint, db[endpoint].map((r) => enrich(db, endpoint, r)));
    if (search) { const nq = norm(search); rows = rows.filter((r) => matches(r, nq)); }
    return { results: rows };
  }
  const body = options.body ? JSON.parse(options.body) : {};
  if (method === "POST") {
    const row = localPrepare(db, endpoint, { ...body, __new: true, id: Math.max(0, ...db[endpoint].map((r) => r.id)) + 1 });
    delete row.__new;
    applyLocalInventory(db, localInventoryDeltas(db, endpoint, null, row));
    db[endpoint].push(row); saveDb(db); return enrich(db, endpoint, row);
  }
  const idx = db[endpoint].findIndex((r) => r.id === id);
  if (idx < 0) throw new Error("السجل غير موجود");
  if (method === "PATCH") {
    const oldRow = db[endpoint][idx];
    const newRow = localPrepare(db, endpoint, { ...oldRow, ...body, id });
    applyLocalInventory(db, localInventoryDeltas(db, endpoint, oldRow, newRow));
    db[endpoint][idx] = newRow;
    saveDb(db); return enrich(db, endpoint, db[endpoint][idx]);
  }
  if (method === "DELETE") {
    const headerCfg = INVENTORY_HEADERS[endpoint];
    for (const [ep, ent] of Object.entries(ENTITIES))
      for (const [name, , type, extra] of ent.fields)
        if (type === "relation" && extra === endpoint &&
            !(headerCfg && ep === headerCfg.child) &&
            (db[ep] || []).some((r) => r[name] === id))
          throw new Error("لا يمكن الحذف: السجل مرتبط بسجلات أخرى");
    applyLocalInventory(db,
      localInventoryDeltas(db, endpoint, db[endpoint][idx], null));
    if (headerCfg)
      db[headerCfg.child] = (db[headerCfg.child] || [])
        .filter((r) => Number(r.invoice) !== id);
    db[endpoint].splice(idx, 1); saveDb(db); return {};
  }
  throw new Error("عملية غير مدعومة");
}

// ---- Supabase REST (PostgREST) data layer ----
// Table names are the endpoints with '-' -> '_' (see supabase/schema.sql);
// column names match the Django/API/frontend field names exactly.
const tableOf = (endpoint) => endpoint.replaceAll("-", "_");
// kind "network" = transient (timeout/offline/5xx): retry, then surface an
// error. kind "schema" = missing table/bad key/RLS: local fallback is only
// allowed before Supabase has ever answered successfully in this session.
// A single slow request must never flip the whole session to local seed
// data (that made dashboard counts drop to the local 95/9/0… values).
let supabaseEverOk = false;
class SupabaseUnavailable extends Error {
  constructor(message, kind = "network") { super(message); this.kind = kind; }
}
async function sbFetch(table, query = "", options = {}) {
  const isGet = !options.method || options.method === "GET";
  let res, lastErr;
  for (let attempt = 0; attempt < (isGet ? 3 : 1); attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, attempt * 700));
    try {
      res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
        ...options,
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          "Content-Type": "application/json",
          ...(options.headers || {}),
        },
        signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
      });
    } catch { lastErr = new SupabaseUnavailable("supabase unreachable"); continue; }
    if (res.status >= 500 && isGet) {
      lastErr = new SupabaseUnavailable(`supabase ${res.status}`); continue;
    }
    break;
  }
  if (!res || (res.status >= 500 && isGet)) throw lastErr;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Missing schema / bad key / RLS block: fall back to local mode so the
    // system keeps working until schema.sql is run and env vars are set.
    if ([401, 403, 404].includes(res.status) ||
        ["PGRST205", "PGRST202", "42P01", "42501"].includes(data?.code)) {
      throw new SupabaseUnavailable(data?.message || `supabase ${res.status}`, "schema");
    }
    if (data?.code === "23503") {
      throw new Error("لا يمكن الحذف أو الحفظ: السجل مرتبط بسجلات أخرى أو العلاقة غير موجودة");
    }
    if (data?.code === "23505") throw new Error("قيمة مكررة: الرمز أو الحساب مستخدم في سجل آخر");
    if (data?.code === "23502") throw new Error("املأ الحقول الإلزامية قبل الحفظ");
    if (data?.code === "23514") throw new Error("قيمة غير مقبولة: تحقق من النسب والمبالغ والمدين/الدائن");
    if (["22P02", "22007", "22008"].includes(data?.code))
      throw new Error("صيغة غير صحيحة: تحقق من الأرقام والتواريخ والوقت");
    const err = new Error(data?.message || data?.hint || `خطأ ${res.status}`);
    err.code = data?.code; throw err;
  }
  supabaseEverOk = true;
  return { res, data };
}
const selectCols = (endpoint) => endpoint === "users"
  ? "id,username,first_name,last_name,email,is_staff,is_active,created_at,updated_at"
  : "*";
// Cache + in-flight de-duplication: relation tables (chart of accounts,
 // currencies, fiscal years…) are fetched once, not on every save/search.
const rowsCache = new Map(), rowsInflight = new Map();
async function sbRows(endpoint) {
  if (rowsCache.has(endpoint)) return rowsCache.get(endpoint);
  if (rowsInflight.has(endpoint)) return rowsInflight.get(endpoint);
  const promise = (async () => {
    const rows = [], page = 1000;
    for (let offset = 0; ; offset += page) {
      const { data } = await sbFetch(tableOf(endpoint),
        `?select=${selectCols(endpoint)}&order=id.asc&limit=${page}&offset=${offset}`);
      rows.push(...(data || []));
      if (!data || data.length < page) break;
    }
    rowsCache.set(endpoint, rows);
    return rows;
  })();
  rowsInflight.set(endpoint, promise);
  try { return await promise; } finally { rowsInflight.delete(endpoint); }
}
async function sbEnrich(endpoint, rows) {
  if (endpoint === "users") rows = rows.map((r) => ({ ...r, user_number: r.id }));
  const relations = (ENTITIES[endpoint]?.fields || [])
    .filter(([, , type]) => type === "relation");
  if (!relations.length || !rows.length) return orderedRows(endpoint, rows);
  const targets = {};
  await Promise.all([...new Set(relations.map((f) => f[3]))].map(async (extra) => {
    try {
      const targetRows = await sbRows(extra);
      targets[extra] = new Map(targetRows.map((r) => [r.id, r]));
    } catch { targets[extra] = new Map(); }
  }));
  return orderedRows(endpoint, rows.map((row) => {
    const out = { ...row };
    for (const [name, , , extra] of relations) {
      const target = row[name] != null ? targets[extra]?.get(row[name]) : null;
      if (target) out[`${name}_label`] = labelOf(target);
    }
    return out;
  }));
}
function sbSanitize(endpoint, body) {
  const out = {};
  for (const [name, , type] of ENTITIES[endpoint]?.fields || []) {
    if (["password","user_number","level"].includes(name) || !(name in body)) continue;
    let value = body[name];
    if (type === "relation") value = value === "" || value == null ? null : Number(value);
    else if (type === "number") value = value === "" || value == null ? 0 : Number(value);
    else if (type === "checkbox") value = Boolean(value);
    else if (type === "date" || name === "booking_time") value = value || null;
    else if (type === "select") { if (!value) continue; } // keep DB default
    else if (value == null) value = "";
    out[name] = value;
  }
  if (["customers", "insurance-companies"].includes(endpoint)) delete out.code; // DB trigger: GL code
  return out;
}
async function sbCount(endpoint) {
  const { res } = await sbFetch(tableOf(endpoint), "?select=id&limit=1",
    { headers: { Prefer: "count=exact" } });
  const total = (res.headers.get("content-range") || "").split("/")[1];
  // A missing/"*" total is unknown, not zero — never report it as 0.
  if (total == null || total === "*" || Number.isNaN(Number(total)))
    throw new SupabaseUnavailable("count unavailable");
  return Number(total);
}
async function supabaseRequest(path, options = {}) {
  const [pathname, query = ""] = path.split("?");
  const parts = pathname.split("/").filter(Boolean);
  const method = options.method || "GET";
  if (parts[0] === "dashboard") {
    const [chart, balances, currencies, customers, insurance, patients, bookings, doctors, medicines] =
      await Promise.all([
        sbCount("chart-accounts"), sbRows("account-balances"), sbRows("currencies"),
        sbCount("customers"), sbCount("insurance-companies"),
        sbCount("patients"), sbCount("bookings"), sbCount("doctors"),
        sbCount("medicines")]);
    const { data: top } = await sbFetch("chart_accounts",
      "?select=level&order=level.desc&limit=1");
    return {
      chart_accounts: chart, chart_levels: top?.[0]?.level || 0,
      account_balances: balances.length,
      balances_by_currency: totalsByCurrency(balances, currencies),
      customers, insurance_companies: insurance, patients, bookings,
      doctors, medicines };
  }
  const endpoint = parts[0], id = parts[1] ? Number(parts[1]) : null;
  if (!ENTITIES[endpoint]) throw new Error("غير موجود");
  const table = tableOf(endpoint);
  if (method === "GET") {
    const search = new URLSearchParams(query).get("search") || "";
    let rows = await sbEnrich(endpoint, await sbRows(endpoint));
    if (search) { const nq = norm(search); rows = rows.filter((r) => matches(r, nq)); }
    return { results: rows };
  }
  const body = options.body ? sbSanitize(endpoint, JSON.parse(options.body)) : {};
  const sbWrite = async (query, method2, payload) => {
    try {
      return await sbFetch(table, query, { method: method2,
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(payload) });
    } catch (e) {
      // Live schema may predate newer columns (source_*, discount/net,
      // lab quantity): strip the unknown column and retry. Invoice lines
      // for booking/radiology also ride in a [بنود:...] marker, and a lab
      // line keeps qty in its barcode marker with price = line total, so
      // nothing is lost before schema.sql is re-run on the live DB.
      if (["PGRST204", "42703"].includes(e.code)) {
        const col = (String(e.message || "").match(/'([a-z_]+)' column/) ||
                     String(e.message || "").match(/column "?([a-z_]+)"?/))?.[1];
        if (col && col in payload) {
          // Never silently drop a non-packet unit or packaging structure:
          // stock would deduct whole packets. Schema must be re-run first.
          if ((table === "pharmacy_invoice_items" && col === "unit" &&
               payload.unit && payload.unit !== "باكت") ||
              (table === "medicines" &&
               ["packets_per_carton", "strips_per_packet", "pills_per_strip"]
                 .includes(col) && Number(payload[col]) > 1))
            throw new Error("وحدات الدواء غير مفعّلة في قاعدة البيانات بعد — أعد تشغيل schema.sql على Supabase ثم حاول مجددًا، لم يُحفظ شيء");
          const rest = { ...payload };
          if (table === "lab_request_items" && col === "quantity" &&
              Number(rest.quantity || 1) !== 1) {
            rest.price = Number(rest.price || 0) * Number(rest.quantity || 1);
            rest.barcode = `${String(rest.barcode || "").split("#q")[0]}#q${rest.quantity}`;
          }
          delete rest[col];
          return sbWrite(query, method2, rest);
        }
      }
      throw e;
    }
  };
  if (method === "POST") {
    const { data } = await sbWrite(`?select=${selectCols(endpoint)}`, "POST", body);
    const saved=(await sbEnrich(endpoint, data || []))[0] || {};
    if(rowsCache.has(endpoint)) rowsCache.set(endpoint,[saved,...rowsCache.get(endpoint)]);
    if(optionsCache.has(endpoint)) optionsCache.set(endpoint,[saved,...optionsCache.get(endpoint)]);
    return saved;
  }
  if (method === "PATCH") {
    const { data } = await sbWrite(
      `?id=eq.${id}&select=${selectCols(endpoint)}`, "PATCH", body);
    if (!data?.length) throw new Error("السجل غير موجود");
    const saved=(await sbEnrich(endpoint, data))[0];
    for(const c of [rowsCache,optionsCache]) if(c.has(endpoint))
      c.set(endpoint,c.get(endpoint).map(r=>r.id===id?{...r,...saved}:r));
    return saved;
  }
  if (method === "DELETE") {
    await sbFetch(table, `?id=eq.${id}`, { method: "DELETE" });
    for(const c of [rowsCache,optionsCache]) if(c.has(endpoint))
      c.set(endpoint,c.get(endpoint).filter(r=>r.id!==id));
    return {};
  }
  throw new Error("عملية غير مدعومة");
}

async function request(path, options = {}) {
  const isWrite = (options.method || "GET") !== "GET";
  if (localMode) { const r = await localRequest(path, options);
    if (isWrite) dashCache = null; return r; }
  if (supabaseConfigured) {
    try {
      const r = await supabaseRequest(path, options);
      if (isWrite) dashCache = null; return r;
    } catch (e) {
      if (e instanceof SupabaseUnavailable) {
        // Never replay a write against local seed data: the server may
        // have committed before a timeout, and local success would lie.
        if ((options.method || "GET") !== "GET")
          throw new Error("تعذر تأكيد الحفظ على قاعدة البيانات — لم يُحفظ محليًا. تحقق من الاتصال ثم أعد المحاولة بعد تحديث القائمة");
        // Transient network failure, or Supabase already worked this
        // session: keep the real data and surface the error instead of
        // silently switching every screen to local seed counts.
        if (e.kind === "network" || supabaseEverOk)
          throw new Error("تعذر الاتصال بقاعدة البيانات مؤقتًا — بياناتك محفوظة، حدّث الصفحة أو أعد المحاولة");
        localMode = true;
        return localRequest(path, options);
      }
      throw e;
    }
  }
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
      ...options,
    });
  } catch {
    localMode = true;
    return localRequest(path, options);
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok && isWrite) dashCache = null;
  if (!res.ok) {
    const message = Object.entries(data)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join("، ") : v}`)
      .join(" | ");
    throw new Error(message || `خطأ ${res.status}`);
  }
  return data;
}

const listOf = (data) => data.results || data;
const labelOf = (row) => row.username
  ? `#${row.id} - ${row.username}`
  : row.code && (row.name_ar || row.name)
    ? `${row.code} - ${row.name_ar || row.name}`
    : row.name_ar || row.name || row.code || `#${row.id}`;

const ICONS = {
  dashboard:"🏠","chart-accounts":"🌳","account-balances":"⚖️","journal-entries":"📒","journal-lines":"🧾",
  "payment-methods":"💳",currencies:"💱","fiscal-years":"📅",customers:"👥","insurance-companies":"🛡️",
  "insurance-groups":"👨‍👩‍👧‍👦","insured-persons":"🧑‍🤝‍🧑",suppliers:"🚚",branches:"🏢",warehouses:"🏬",
  items:"📦","purchase-invoices":"🧾","purchase-invoice-items":"🛒",users:"👤",permissions:"🔐",
  "user-permissions":"✅",clinics:"🏥",doctors:"🩺",patients:"🧑‍🦽",bookings:"🗓️",diagnoses:"📋",
  "diagnosis-services":"🩻","radiology-services":"☢️","radiology-requests":"🖥️","radiology-results":"📄",
  "lab-groups":"🧪","lab-tests":"🔬","lab-requests":"🧫","lab-request-items":"🧴","lab-results":"📊",
  "medicine-groups":"💊","medicine-categories":"🏷️",medicines:"💊","pharmacy-invoices":"🧾",
  "pharmacy-invoice-items":"🛍️","booking-items":"🧾","radiology-request-items":"🩻",
};
const GROUP_ICONS = {"المحاسبة والأستاذ العام":"📚","العملاء والتأمين":"🛡️","المخزون والمشتريات":"📦","المستخدمون والصلاحيات":"🔐","العيادة والاستقبال":"🏥","الأشعة":"🩻","المختبر":"🔬","الصيدلية":"💊"};
const iconOf = (endpoint) => ICONS[endpoint] || "✚";
// ---- Reports / traceability: journal entry <-> source document ----
const SOURCE_TYPES = { "حجز واستقبال": "bookings", "فاتورة شراء": "purchase-invoices",
  "فاتورة صيدلية": "pharmacy-invoices", "طلب مختبر": "lab-requests",
  "طلب أشعة": "radiology-requests", "رصيد افتتاحي": "account-balances" };
const SOURCE_ENDPOINTS = [...new Set(Object.values(SOURCE_TYPES))];
const sourceEndpointOf = (entry) => {
  if (!entry) return null;
  const ep = SOURCE_TYPES[entry.source_type];
  if (ep && Number(entry.source_id) > 0) return { endpoint: ep, id: Number(entry.source_id) };
  const m = String(entry.description || "").match(/\[مصدر\s+([a-z-]+)#(\d+)\]/);
  return m && SOURCE_ENDPOINTS.includes(m[1]) ? { endpoint: m[1], id: Number(m[2]) } : null;
};
const cleanDesc = (entry) => String(entry?.description || "")
  .replace(/\s*\[مصدر\s+[a-z-]+#\d+\]/g, "").trim();
const fmtMoney = (v) => Number(v || 0).toLocaleString("en-US",
  { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const optionsCache = new Map(), optionsInflight = new Map();
const pageCache = new Map(); let dashCache = null;
// Automatic journal posting (autoJournal.js): one balanced, posted,
// linked entry per saved document; updated on re-save, removed on
// cancel/delete. Runs through request() so Supabase, Django and the
// local fallback all behave the same.
const journalApi = {
  list: async (ep) => listOf(await request(`/${ep}/?page_size=500`)),
  create: (ep, body) => request(`/${ep}/`,
    { method: "POST", body: JSON.stringify(body) }),
  update: (ep, id, body) => request(`/${ep}/${id}/`,
    { method: "PATCH", body: JSON.stringify(body) }),
  remove: (ep, id) => request(`/${ep}/${id}/`, { method: "DELETE" }),
};
async function autoJournalRefs() {
  const get = async (ep) => {
    const cached = optionsCache.get(ep) || pageCache.get(ep);
    if (cached) return cached;
    const rows = listOf(await request(`/${ep}/?page_size=500`)
      .catch(() => ({ results: [] })));
    if (rows.length) optionsCache.set(ep, rows);
    return rows;
  };
  const [chart, paymentMethods, insuranceCompanies, customers, suppliers,
    currencies] = await Promise.all(["chart-accounts", "payment-methods",
    "insurance-companies", "customers", "suppliers", "currencies"].map(get));
  return { chart, paymentMethods, insuranceCompanies, customers, suppliers,
    currencies };
}
const clearJournalCaches = () => {
  for (const ep of ["journal-entries", "journal-lines"]) {
    pageCache.delete(ep); optionsCache.delete(ep); rowsCache.delete(ep);
  }
};
async function syncDocJournal(endpoint, doc) {
  const result = await syncAutoJournal(journalApi, endpoint, doc,
    await autoJournalRefs());
  clearJournalCaches();
  return result;
}
async function removeDocJournal(endpoint, docId) {
  const removed = await removeAutoJournal(journalApi, endpoint, docId);
  if (removed) clearJournalCaches();
  return removed;
}
// Standalone invoice-line screens: recalculate the parent header from its
// lines, then re-post its automatic journal entry from the new totals.
const CHILD_PARENT = {
  "booking-items": ["bookings", "booking", "clinic", "price"],
  "radiology-request-items": ["radiology-requests", "request", "service", "price"],
  "lab-request-items": ["lab-requests", "request", "test", "price"],
  "pharmacy-invoice-items": ["pharmacy-invoices", "invoice", "medicine", "sale_price"],
  "purchase-invoice-items": ["purchase-invoices", "invoice", "item", "purchase_price"] };
async function recalcParentDoc(childEndpoint, parentId) {
  const cfg = CHILD_PARENT[childEndpoint];
  if (!cfg || !parentId) return null;
  const [parentEp, parentKey, , priceKey] = cfg;
  const siblings = listOf(await childRequest(
    `/${childEndpoint}/?page_size=500`, {}, true) || { results: [] })
    .filter((r) => Number(r[parentKey]) === Number(parentId));
  const subtotal = siblings.reduce((t, r) =>
    t + Number(r.quantity ?? 1) * Number(r[priceKey] || 0), 0);
  const parents = optionsCache.get(parentEp) || pageCache.get(parentEp) ||
    listOf(await request(`/${parentEp}/?page_size=500`));
  const parent = parents.find((r) => Number(r.id) === Number(parentId));
  if (!parent) return null;
  const discount = Number(parent.discount || 0);
  const tax = parentEp === "purchase-invoices"
    ? siblings.reduce((t, r) => t + Number(r.tax || 0), 0) : 0;
  const net = Math.max(0, subtotal - discount + tax);
  const patch = parentEp === "bookings"
    ? { amount: subtotal, net_amount: net }
    : parentEp === "radiology-requests"
      ? { price: subtotal, net_amount: net,
          remaining_amount: Math.max(0, net - Number(parent.paid_amount || 0)) }
      : { total_amount: subtotal, net_amount: net,
          ...(parentEp === "purchase-invoices" ? { tax } : {}) };
  await request(`/${parentEp}/${parentId}/`,
    { method: "PATCH", body: JSON.stringify(patch) });
  pageCache.delete(parentEp); optionsCache.delete(parentEp);
  rowsCache.delete(parentEp);
  const stockEp = { "pharmacy-invoice-items": "medicines",
    "purchase-invoice-items": "items" }[childEndpoint];
  if (stockEp) { pageCache.delete(stockEp);
    optionsCache.delete(stockEp); rowsCache.delete(stockEp); }
  await syncDocJournal(parentEp, { ...parent, ...patch });
  return { parentEp, parent, patch };
}
function prefetchIdle(){
  const run=()=>["account-balances","chart-accounts","currencies","fiscal-years","payment-methods","customers"]
    .forEach(ep=>{ if(!pageCache.has(ep)) request(`/${ep}/?page_size=500`)
      .then(d=>pageCache.set(ep,listOf(d))).catch(()=>{}); });
  if(window.requestIdleCallback) requestIdleCallback(run,{timeout:2500}); else setTimeout(run,600);
}
function useOptions(endpoint) {
  const [options, setOptions] = useState(() => optionsCache.get(endpoint) || []);
  useEffect(() => {
    if (!endpoint) return;
    if (optionsCache.has(endpoint)) { setOptions(optionsCache.get(endpoint)); return; }
    if (!optionsInflight.has(endpoint)) {
      optionsInflight.set(endpoint, request(`/${endpoint}/?page_size=500`)
        .then((data) => { const rows = listOf(data); optionsCache.set(endpoint, rows); return rows; })
        .catch(() => [])
        .finally(() => optionsInflight.delete(endpoint)));
    }
    let live = true;
    optionsInflight.get(endpoint).then((rows) => live && setOptions(rows));
    return () => { live = false; };
  }, [endpoint]);
  return options;
}

const Field = memo(function Field({ field, value, onChange, endpoint, editing, form }) {
  const [name, label, type, extra] = field;
  let options = useOptions(type === "relation" ? extra : null);
  const groups = useOptions(name === "insured_person" ? "insurance-groups" : null);
  const clinicRows = useOptions(
    extra === "doctors" && form && "clinic" in form ? "clinics" : null);
  const isPatientPicker = name === "patient" && extra === "patients";
  const doctorBookings = useOptions(isPatientPicker ? "bookings" : null);
  const doctorDiagnoses = useOptions(isPatientPicker ? "diagnoses" : null);
  const doctorLab = useOptions(isPatientPicker ? "lab-requests" : null);
  const doctorRadiology = useOptions(isPatientPicker ? "radiology-requests" : null);
  const doctorPharmacy = useOptions(isPatientPicker ? "pharmacy-invoices" : null);
  if (name === "insured_person")
    options = filterInsuredPersons(options, groups,
      form?.insurance_company, value);
  if (name === "payment_method")
    options = filterPaymentMethods(options, form?.payment_type, value);
  const isClinicDoctorPicker = extra === "doctors" && form && "clinic" in form;
  if (isClinicDoctorPicker)
    options = filterDoctorsByClinic(options, form.clinic, value, clinicRows);
  if (extra === "chart-accounts") options = sortChart(options);
  if (type === "relation")
    options = options.filter((o) => o.is_active !== false || o.id === Number(value));
  if (extra === "chart-accounts" && ["account", "wallet_account"].includes(name))
    options = options.filter((o) => Number(o.level) === 6 || o.id === Number(value));
  if (endpoint === "chart-accounts" && name === "parent")
    options = options.filter((o) => Number(o.level) < 6 && o.id !== editing?.id);
  if (endpoint === "permissions" && name === "parent")
    options = options.filter((o) => o.id !== editing?.id);
  if (type === "checkbox") {
    return (
      <label className="check">
        <input type="checkbox" checked={!!value}
               onChange={(e) => onChange(name, e.target.checked)} />
        {label}
      </label>
    );
  }
  if (type === "auto") return (
    <label className="field"><span>{label}</span>
      <input readOnly value={value ?? ""} placeholder="يُولّد تلقائيًا عند الحفظ" /></label>);
  return (
    <label className="field">
      <span>{label}</span>
      {type === "textarea" ? (
        <textarea value={value ?? ""} rows={2}
                  onChange={(e) => onChange(name, e.target.value)} />
      ) : type === "select" ? (
        <select value={value ?? ""} onChange={(e) => onChange(name, e.target.value)}>
          <option value="">اختر…</option>
          {extra.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : type === "relation" ? (
        <select value={value ?? ""}
                onChange={(e) => onChange(name, e.target.value ? Number(e.target.value) : null)}>
          <option value="">{isPatientPicker && form?.doctor
            ? "مريض جديد / غير محدد…"
            : isClinicDoctorPicker && !form?.clinic
              ? "اختر العيادة أولًا…"
              : isClinicDoctorPicker && !options.length
                ? "لا أطباء مرتبطون بهذه العيادة" : "اختر…"}</option>
          {isPatientPicker && form?.doctor ? (() => {
            const { linked, others } = groupPatients(options,
              linkedPatientIds(form.doctor, [doctorBookings, doctorDiagnoses,
                doctorLab, doctorRadiology, doctorPharmacy]));
            const opt = (o) => <option key={o.id} value={o.id}>{labelOf(o)}</option>;
            return <>
              {linked.length > 0 &&
                <optgroup label="مرضى الدكتور">{linked.map(opt)}</optgroup>}
              <optgroup label="مريض جديد عند الدكتور — كل المرضى">
                {others.map(opt)}</optgroup>
            </>;
          })() : options.map((o) => (
            <option key={o.id} value={o.id}>{labelOf(o)}{extra === "medicines" ? ` — المتاح ${formatStock(o)}` : extra === "items" ? ` — المتاح ${Number(o.quantity || 0)}` : ""}{extra === "insured-persons" && o.card_number ? ` — بطاقة ${o.card_number}` : ""}</option>))}
        </select>
      ) : (
        <input type={type === "number" ? "number" : type === "date" ? "date"
                     : name === "booking_time" ? "time"
                     : name === "password" ? "password" : "text"}
               min={type === "number" ? "0" : undefined}
               max={type === "number" && name !== "exchange_rate" && /(rate|percent)/.test(name) ? "100" : undefined}
               step={type === "number" ? "0.01" : undefined}
               value={value ?? ""}
               onChange={(e) => onChange(name, e.target.value)} />
      )}
    </label>
  );
});

const REQUIRED = {
  users:["username"],"chart-accounts":["name"],currencies:["name_ar"],
  "fiscal-years":["name","start_date","end_date"],
  "account-balances":["account","fiscal_year","currency"],
  "journal-entries":["entry_date"],"journal-lines":["entry","account"],
  "payment-methods":["name"],customers:["name_ar","account"],
  "insurance-companies":["name_ar","account"],
  "insurance-groups":["company","name"],"insured-persons":["group","name"],
  suppliers:["name_ar"],branches:["name"],warehouses:["branch","name"],
  items:["name_ar"],"purchase-invoices":["invoice_date","supplier"],
  "purchase-invoice-items":["invoice","item"],permissions:["name"],
  "user-permissions":["user","permission"],clinics:["name_ar"],
  doctors:["name_ar"],patients:["name_ar"],bookings:["booking_date","patient"],
  diagnoses:["booking","patient","diagnosis"],
  "diagnosis-services":["diagnosis","service_name"],
  "radiology-services":["name_ar"],
  "radiology-requests":["request_date","patient"],
  "booking-items":["booking","clinic"],
  "radiology-request-items":["request","service"],
  "radiology-results":["request","result","result_date"],
  "lab-groups":["name_ar"],"lab-tests":["name_ar"],
  "lab-requests":["request_date","patient"],
  "lab-request-items":["request","test"],
  "lab-results":["request","test","result_date"],
  "medicine-groups":["name_ar"],"medicine-categories":["name_ar"],
  medicines:["name_ar","packets_per_carton","strips_per_packet","pills_per_strip"],
  "pharmacy-invoices":["invoice_date"],
  "pharmacy-invoice-items":["invoice","medicine"],
};
// Own state + debounce: typing re-renders only this input, never the table.
const SearchInput = memo(function SearchInput({ initial, onSearch }) {
  const [value, setValue] = useState(initial || "");
  useEffect(() => {
    const t = setTimeout(() => onSearch(value), 200);
    return () => clearTimeout(t);
  }, [value, onSearch]);
  return <input className="search" placeholder="ابحث بالرمز أو الاسم…"
                value={value} onChange={(e) => setValue(e.target.value)} />;
});
// ---- Invoice line items: every operation form (booking / radiology / lab /
// pharmacy / purchase) edits its lines inline — add/remove, qty × price,
// auto subtotal, discount (header field), tax (purchase), net. Lines persist
// in their child table; booking/radiology lines also ride in a [بنود:...]
// marker on the header so they survive on the live DB before schema.sql is
// re-run there (their child tables are new).
const INVOICE_LINES = {
  bookings: { child: "booking-items", parent: "booking", item: "clinic",
    catalog: "clinics", priceKey: "price", catalogPrice: "price",
    label: "الخدمة / العيادة", hide: ["amount", "net_amount"],
    markerField: "initial_diagnosis" },
  "radiology-requests": { child: "radiology-request-items", parent: "request",
    item: "service", catalog: "radiology-services", priceKey: "price",
    catalogPrice: "price", label: "خدمة الأشعة",
    hide: ["service", "price", "net_amount", "remaining_amount"],
    markerField: "notes" },
  "lab-requests": { child: "lab-request-items", parent: "request",
    item: "test", catalog: "lab-tests", priceKey: "price",
    catalogPrice: "price", label: "الفحص", hide: ["total_amount", "net_amount"] },
  "pharmacy-invoices": { child: "pharmacy-invoice-items", parent: "invoice",
    item: "medicine", catalog: "medicines", priceKey: "sale_price",
    catalogPrice: "sale_price", label: "العلاج",
    hide: ["total_amount", "net_amount"] },
  "purchase-invoices": { child: "purchase-invoice-items", parent: "invoice",
    item: "item", catalog: "items", priceKey: "purchase_price",
    catalogPrice: "purchase_price", label: "الصنف",
    hide: ["total_amount", "net_amount", "tax"] },
};
const lineKey = () => `l${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const blankLine = () => ({ key: lineKey(), id: null, item: "", quantity: 1, price: "", unit: "باكت" });
const encodeLinesMarker = (lines) => {
  const raw = JSON.stringify(lines.map((l) => [Number(l.item), Number(l.quantity || 0), Number(l.price || 0)]));
  return `[بنود:${btoa(unescape(encodeURIComponent(raw)))}]`;
};
const decodeLinesMarker = (text) => {
  const m = String(text || "").match(/\[بنود:([A-Za-z0-9+/=]+)\]/);
  if (!m) return null;
  try {
    return JSON.parse(decodeURIComponent(escape(atob(m[1]))))
      .map(([item, quantity, price]) => ({ key: lineKey(), id: null, item, quantity, price }));
  } catch { return null; }
};
const stripLinesMarker = (text) =>
  String(text || "").replace(/\s*\[بنود:[A-Za-z0-9+/=]+\]/g, "").trim();
const invoiceTotals = (endpoint, lines, form) => {
  const subtotal = lines.reduce((t, l) =>
    t + Number(l.quantity || 0) * Number(l.price || 0), 0);
  const discount = Number(form?.discount || 0);
  const lineTax = lines.reduce((t, l) => t + Number(l.tax || 0), 0);
  const tax = endpoint === "purchase-invoices" ? lineTax : 0;
  const net = Math.max(0, subtotal - discount + tax);
  const insuranceRate = Number(form?.insurance_pay_rate || 0);
  const insuranceAmount = Math.round(net * insuranceRate) / 100;
  return { subtotal, discount, tax, net, insuranceRate, insuranceAmount,
           patientShare: Math.max(0, net - insuranceAmount) };
};
// Child-table request that never flips the whole app to local mode when the
// live DB has not got the new table yet (marker fallback covers that case).
async function childRequest(path, options = {}, allowMissing = false) {
  if (supabaseConfigured && !localMode) {
    try { return await supabaseRequest(path, options); }
    catch (e) {
      if (e instanceof SupabaseUnavailable) {
        if (allowMissing) return null;
        throw new Error("جدول البنود غير متاح في قاعدة البيانات بعد — لم يُحفظ شيء، أعد تشغيل schema.sql ثم حاول مجددًا");
      }
      throw e;
    }
  }
  return request(path, options);
}
function InvoiceLines({ endpoint, lines, setLines, form, loading }) {
  const cfg = INVOICE_LINES[endpoint];
  const catalog = useOptions(cfg.catalog);
  const totals = invoiceTotals(endpoint, lines, form);
  const update = (key, patch) => setLines((ls) =>
    ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pick = (line, value) => {
    const item = value ? Number(value) : "";
    const found = catalog.find((c) => c.id === item);
    update(line.key, { item,
      price: found
        ? (endpoint === "pharmacy-invoices"
            ? unitPrice(found, line.unit || "باكت")
            : Number(found[cfg.catalogPrice] || 0))
        : line.price });
  };
  const pickUnit = (line, unit) => {
    const found = catalog.find((c) => c.id === Number(line.item));
    update(line.key, { unit,
      price: found ? unitPrice(found, unit) : line.price });
  };
  return (
    <div className="invoice-lines">
      <div className="invoice-lines-head">
        <b>بنود الفاتورة</b>
        <button type="button" className="primary small"
                onClick={() => setLines((ls) => [...ls, blankLine()])}>
          ＋ إضافة بند
        </button>
      </div>
      {loading && <p className="invoice-lines-note">جارٍ تحميل البنود…</p>}
      {!loading && lines.map((line, ix) => (
        <div className="invoice-line" key={line.key}>
          <label className="field grow"><span>{cfg.label} {ix + 1}</span>
            <select value={line.item ?? ""}
                    onChange={(e) => pick(line, e.target.value)}>
              <option value="">اختر…</option>
              {catalog.map((c) => (
                <option key={c.id} value={c.id}>{labelOf(c)}{cfg.catalog === "medicines" ? ` — المتاح ${formatStock(c)}` : cfg.catalog === "items" ? ` — المتاح ${Number(c.quantity || 0)}` : ""}</option>))}
            </select></label>
          {endpoint === "pharmacy-invoices" &&
            <label className="field qty"><span>الوحدة</span>
              <select value={line.unit || "باكت"}
                      onChange={(e) => pickUnit(line, e.target.value)}>
                {MEDICINE_UNITS.map((u) =>
                  <option key={u} value={u}>{u}</option>)}
              </select></label>}
          <label className="field qty"><span>الكمية</span>
            <input type="number" min="0" step="0.01" value={line.quantity}
                   onChange={(e) => update(line.key, { quantity: e.target.value })} /></label>
          <label className="field price"><span>السعر</span>
            <input type="number" min="0" step="0.01" value={line.price}
                   onChange={(e) => update(line.key, { price: e.target.value })} /></label>
          {endpoint === "purchase-invoices" && <>
            <label className="field price"><span>سعر البيع</span>
              <input type="number" min="0" step="0.01" value={line.sale_price ?? ""}
                     onChange={(e) => update(line.key, { sale_price: e.target.value })} /></label>
            <label className="field price"><span>ضريبة البند</span>
              <input type="number" min="0" step="0.01" value={line.tax ?? 0}
                     onChange={(e) => update(line.key, { tax: e.target.value })} /></label></>}
          <div className="field line-total"><span>مبلغ البند</span>
            <strong>{fmtMoney(Number(line.quantity || 0) * Number(line.price || 0))}</strong></div>
          <button type="button" className="danger line-remove" title="حذف البند"
                  aria-label={`حذف البند ${ix + 1}`}
                  onClick={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}>
            🗑️
          </button>
        </div>))}
      {!loading && !lines.length &&
        <p className="invoice-lines-note">لا بنود بعد — اضغط «إضافة بند».</p>}
      <div className="invoice-totals">
        <span>الإجمالي <strong>{fmtMoney(totals.subtotal)}</strong></span>
        <span>الخصم <strong>-{fmtMoney(totals.discount)}</strong></span>
        {endpoint === "purchase-invoices" &&
          <span>الضريبة <strong>+{fmtMoney(totals.tax)}</strong></span>}
        <span className="net">الصافي <strong>{fmtMoney(totals.net)}</strong></span>
        {totals.insuranceRate > 0 && <>
          <span>على التأمين ({totals.insuranceRate}%) <strong>{fmtMoney(totals.insuranceAmount)}</strong></span>
          <span>على المريض <strong>{fmtMoney(totals.patientShare)}</strong></span></>}
        {endpoint === "radiology-requests" &&
          <span>المتبقي <strong>{fmtMoney(Math.max(0,
            totals.net - Number(form?.paid_amount || 0)))}</strong></span>}
      </div>
    </div>
  );
}
const blankJournalLine = () => ({ key: lineKey(), id: null, account: "", debit: "", credit: "", note: "" });
function JournalLines({ lines, setLines, loading }) {
  const accounts = sortChart(useOptions("chart-accounts"))
    .filter((a) => Number(a.level) === 6 || lines.some((l) => Number(l.account) === a.id));
  const totals = lines.reduce((t, l) => ({ d: t.d + Number(l.debit || 0),
    c: t.c + Number(l.credit || 0) }), { d: 0, c: 0 });
  const update = (key, patch) => setLines((ls) =>
    ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div className="invoice-lines">
      <div className="invoice-lines-head"><b>سطور القيد (مستوى سادس فقط)</b>
        <button type="button" className="primary small"
                onClick={() => setLines((ls) => [...ls, blankJournalLine()])}>＋ إضافة سطر</button></div>
      {loading && <p className="invoice-lines-note">جارٍ تحميل سطور القيد…</p>}
      {!loading && lines.map((line, ix) => (
        <div className="invoice-line" key={line.key}>
          <label className="field grow"><span>الحساب {ix + 1}</span>
            <select value={line.account ?? ""}
                    onChange={(e) => update(line.key, { account: e.target.value ? Number(e.target.value) : "" })}>
              <option value="">اختر حساب مستوى سادس…</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{labelOf(a)}</option>)}
            </select></label>
          <label className="field price"><span>مدين</span>
            <input type="number" min="0" step="0.01" value={line.debit}
                   onChange={(e) => update(line.key, { debit: e.target.value, credit: e.target.value ? "" : line.credit })} /></label>
          <label className="field price"><span>دائن</span>
            <input type="number" min="0" step="0.01" value={line.credit}
                   onChange={(e) => update(line.key, { credit: e.target.value, debit: e.target.value ? "" : line.debit })} /></label>
          <label className="field grow"><span>ملاحظة</span>
            <input value={line.note || ""}
                   onChange={(e) => update(line.key, { note: e.target.value })} /></label>
          <button type="button" className="danger line-remove" title="حذف السطر"
                  aria-label={`حذف السطر ${ix + 1}`}
                  onClick={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}>🗑️</button>
        </div>))}
      <div className="invoice-totals">
        <span>إجمالي المدين <strong>{fmtMoney(totals.d)}</strong></span>
        <span>إجمالي الدائن <strong>{fmtMoney(totals.c)}</strong></span>
        <span className="net">{Math.abs(totals.d - totals.c) < 0.005 && totals.d > 0
          ? "✅ القيد متوازن" : `⚠️ الفرق ${fmtMoney(Math.abs(totals.d - totals.c))}`}</span>
      </div>
    </div>);
}
function EntityPage({ entity, notify, onBack, onTrace, initialSearch, prefill }) {
  const [allRows, setAllRows] = useState(() => pageCache.get(entity.endpoint) || []);
  const [loading, setLoading] = useState(() => !pageCache.has(entity.endpoint));
  const [debounced, setDebounced] = useState(initialSearch || "");
  const [visible, setVisible] = useState(100);
  const [editing, setEditing] = useState(null); // null | {} | row
  const [form, setForm] = useState({});
  const [error, setError] = useState("");
  const [lines, setLines] = useState([]);
  const [deletedLineIds, setDeletedLineIds] = useState([]);
  const [linesLoading, setLinesLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [linesLoadFailed, setLinesLoadFailed] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [history, setHistory] = useState(null); // {patient, timeline} | null
  const openHistory = async (patient) => {
    setHistory({ patient, timeline: null });
    const eps = ["bookings", "diagnoses", "lab-requests", "lab-results",
      "radiology-requests", "radiology-results", "radiology-services",
      "pharmacy-invoices", "clinics", "doctors"];
    const data = {};
    await Promise.all(eps.map(async (ep) => {
      data[ep] = pageCache.get(ep) || optionsCache.get(ep) ||
        listOf(await request(`/${ep}/?page_size=500`).catch(() => ({ results: [] })));
    }));
    setHistory({ patient, timeline: buildPatientTimeline(patient, data) });
  };
  const savingRef = useRef(false);
  const lineCfg = INVOICE_LINES[entity.endpoint];
  const isJournal = entity.endpoint === "journal-entries";
  const lineToken = useRef(0);
  const originalLinesRef = useRef([]);
  const columns = useMemo(() => {
    if (entity.endpoint === "medicines")
      return entity.fields.filter(([n]) =>
        ["code", "name_ar", "packets_per_carton", "strips_per_packet",
         "pills_per_strip", "sale_price", "pill_price", "stock_breakdown"]
          .includes(n));
    if (entity.endpoint === "patients")
      return entity.fields.filter(([n]) =>
        ["code", "national_id", "name_ar", "phone", "birth_date",
         "blood_type", "patient_type"].includes(n));
    const money = ["amount","total_amount","net_amount","remaining_amount","price","debit","credit","status","is_posted","payment_type"];
    const base = entity.fields.filter(([n]) => n !== "password");
    const picked = base.slice(0, 5);
    for (const f of base) if (money.includes(f[0]) && !picked.includes(f)) picked.push(f);
    return picked.slice(0, 8);
  }, [entity]);

  // Load the entity once; searching is instant client-side filtering over a
  // precomputed normalized index (zero requests per keystroke).
  useEffect(() => {
    let live = true;
    request(`/${entity.endpoint}/?page_size=500`)
      .then((data) => { if (live) { const r=listOf(data); pageCache.set(entity.endpoint,r); setAllRows(r); setError(""); setLoading(false); } })
      .catch((e) => live && (setLoading(false), setError(`تعذر الاتصال بالخادم: ${e.message}`)));
    return () => { live = false; };
  }, [entity]);
  const onSearch = useCallback((v) => { setDebounced(v); setVisible(100); }, []);
  const indexed = useMemo(
    () => allRows.map((row) => ({ row, q: norm(JSON.stringify(row)) })), [allRows]);
  const rows = useMemo(() => {
    const nq = norm(debounced);
    const base = !nq ? allRows
      : entity.endpoint === "patients"
        ? allRows.filter((r) => patientMatchesId(r, debounced) ||
            norm(JSON.stringify(r)).includes(nq))
        : indexed.filter((x) => x.q.includes(nq)).map((x) => x.row);
    return orderedRows(entity.endpoint, base);
  }, [indexed, allRows, debounced]);

  const openForm = (row) => {
    setEditing(row || {});
    const initial = {};
    for (const [name, , type] of entity.fields) {
      initial[name] = row ? row[name] ?? (type === "checkbox" ? false : "")
                          : type === "checkbox" ? name === "is_active" : "";
    }
    if (entity.endpoint === "medicines") {
      if (!row) Object.assign(initial,
        { packets_per_carton: 1, strips_per_packet: 1, pills_per_strip: 10 });
      else {
        if (!initial.packets_per_carton) initial.packets_per_carton = 1;
        initial.strips_per_packet = row.strips_per_packet ?? row.unit_contains ?? 1;
        if (!initial.pills_per_strip) initial.pills_per_strip = 1;
      }
      const prices = medicinePrices(initial);
      Object.assign(initial, { carton_price: prices.carton,
        strip_price: prices.strip, pill_price: prices.pill,
        half_pill_price: prices.halfPill, stock_breakdown: formatStock(initial) });
    }
    if (entity.endpoint === "pharmacy-invoice-items" && !initial.unit)
      initial.unit = "باكت";
    if (!row && ["bookings", ...ORDER_ENDPOINTS].includes(entity.endpoint))
      initial.status = PENDING_PAYMENT;
    setForm(initial);
    setDeletedLineIds([]);
    setLinesLoadFailed(false);
    originalLinesRef.current = [];
    setLines([]);
    setError("");
    const token = ++lineToken.current;
    if (isJournal) {
      if (!row?.id) { setLines([blankJournalLine(), blankJournalLine()]); return; }
      setLinesLoading(true);
      childRequest(`/journal-lines/?page_size=500`)
        .then((data) => { if (lineToken.current !== token) return;
          const mine = listOf(data).filter((r) => Number(r.entry) === Number(row.id));
          setLines(mine.length ? mine.map((r) => ({ key: lineKey(), id: r.id,
            account: r.account, debit: r.debit || "", credit: r.credit || "", note: r.note || "" }))
            : [blankJournalLine(), blankJournalLine()]); })
        .catch((e) => { if (lineToken.current === token) { setLines([]); setLinesLoadFailed(true); setError(`تعذر تحميل سطور القيد — أغلق النافذة وأعد فتحها قبل الحفظ: ${e.message}`); } })
        .finally(() => { if (lineToken.current === token) setLinesLoading(false); });
      return;
    }
    if (!lineCfg) { setLines([]); return; }
    const markerLines = lineCfg.markerField
      ? decodeLinesMarker(row?.[lineCfg.markerField]) : null;
    if (!row?.id) { setLines(markerLines?.length ? markerLines : [blankLine()]); return; }
    setLinesLoading(true);
    childRequest(`/${lineCfg.child}/?page_size=500`, {}, Boolean(lineCfg.markerField))
      .then((data) => {
        if (lineToken.current !== token) return;
        const mine = (data ? listOf(data) : [])
          .filter((r) => Number(r[lineCfg.parent]) === Number(row.id));
        if (mine.length) {
          originalLinesRef.current = mine;
          setLines(mine.map((r) => {
            let quantity = Number(r.quantity ?? 1), price = Number(r[lineCfg.priceKey] || 0);
            const qm = String(r.barcode || "").match(/#q([0-9.]+)$/);
            if (qm && (r.quantity == null)) { quantity = Number(qm[1]); price = quantity ? price / quantity : price; }
            return { key: lineKey(), id: r.id, item: r[lineCfg.item],
                     quantity, price, unit: r.unit || "باكت",
                     sale_price: r.sale_price, tax: r.tax, raw: r };
          }));
        } else if (markerLines?.length) setLines(markerLines);
        else if (entity.endpoint === "bookings" && row.clinic)
          setLines([{ ...blankLine(), item: row.clinic, price: Number(row.amount || 0) }]);
        else if (entity.endpoint === "radiology-requests" && row.service)
          setLines([{ ...blankLine(), item: row.service, price: Number(row.price || 0) }]);
        else setLines([{ ...blankLine(),
          price: Number(row.total_amount || row.amount || row.price || 0) }]);
      })
      .catch((e) => { if (lineToken.current !== token) return;
        if (markerLines?.length) setLines(markerLines);
        else { setLines([]); setLinesLoadFailed(true); setError(`تعذر تحميل بنود الفاتورة — أغلق النافذة وأعد فتحها قبل الحفظ: ${e.message}`); } })
      .finally(() => { if (lineToken.current === token) setLinesLoading(false); });
  };
  useEffect(() => {
    if (!prefill) return;
    const initial = {};
    for (const [name, , type] of entity.fields)
      initial[name] = type === "checkbox" ? name === "is_active" : "";
    setForm({ ...initial, ...prefill });
    setEditing({});
    originalLinesRef.current = [];
    if (lineCfg) setLines([blankLine()]);
    if (isJournal) setLines([blankJournalLine(), blankJournalLine()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const onLinesChange = useCallback((updater) => {
    setLines((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      const gone = prev.filter((l) => l.id && !next.some((n) => n.key === l.key))
        .map((l) => l.id);
      if (gone.length) setDeletedLineIds((d) => [...new Set([...d, ...gone])]);
      return next;
    });
  }, []);
  const onFieldChange = useCallback((name, value) => setForm((f) => {
    let next = { ...f, [name]: value };
    if (name === "payment_type" || name === "patient_type")
      next = cleanPaymentBody(entity.endpoint, next);
    if (name === "clinic" && "doctor" in next && next.doctor) {
      const doctor = (optionsCache.get("doctors") || pageCache.get("doctors") || [])
        .find((r) => r.id === Number(next.doctor));
      if (!doctorBelongsToClinic(doctor, value)) next.doctor = null;
    }
    if (name === "doctor" && value && "clinic" in next && !next.clinic) {
      const doctor = (optionsCache.get("doctors") || pageCache.get("doctors") || [])
        .find((r) => r.id === Number(value));
      if (doctor?.clinic) next.clinic = doctor.clinic;
    }
    if (name === "insurance_company") {
      next.insured_person = null; next.insurance_card_number = "";
    }
    if (name === "patient" && value) {
      const patient = (optionsCache.get("patients") || [])
        .find((r) => r.id === Number(value));
      if (patient?.insured_person && next.payment_type === "تأمين") {
        next.insured_person = patient.insured_person;
        next.insurance_card_number = patient.insurance_card_number || "";
      }
    }
    if (name === "insured_person" && value) {
      const person = (optionsCache.get("insured-persons") || [])
        .find((r) => r.id === Number(value));
      if (person) {
        if (person.card_number) next.insurance_card_number = person.card_number;
        if (Number(person.insurance_rate) > 0)
          next.insurance_pay_rate = person.insurance_rate;
      }
    }
    if (entity.endpoint === "medicines" &&
        ["packets_per_carton", "strips_per_packet", "pills_per_strip",
         "sale_price", "quantity"].includes(name)) {
      const prices = medicinePrices(next);
      Object.assign(next, { carton_price: prices.carton,
        strip_price: prices.strip, pill_price: prices.pill,
        half_pill_price: prices.halfPill, stock_breakdown: formatStock(next) });
    }
    if (entity.endpoint === "pharmacy-invoice-items" &&
        ["medicine", "unit"].includes(name)) {
      const med = (optionsCache.get("medicines") || pageCache.get("medicines") || [])
        .find((r) => r.id === Number(next.medicine));
      if (med) next.sale_price = unitPrice(med, next.unit || "باكت");
    }
    return next;
  }), [entity.endpoint]);

  // Optimistic save/delete: UI updates instantly, exactly one request is
  // sent, no refetch of the list or relation tables afterwards.
  const save = async (e) => {
    e.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    try { await saveInner(); } finally { savingRef.current = false; }
  };
  const saveInner = async () => {
    if (linesLoadFailed) { setError("بنود هذا السجل لم تُحمّل — أغلق النافذة وأعد فتحها قبل الحفظ"); return; }
    const missing = (REQUIRED[entity.endpoint] || [])
      .filter((name) => form[name] === "" || form[name] == null ||
        (typeof form[name] === "string" && !form[name].trim()))
      .map((name) => entity.fields.find(([n]) => n === name)?.[1] || name);
    if (missing.length) { setError(`املأ الحقول الإلزامية: ${missing.join("، ")}`); return; }
    for (const [name, label, type] of entity.fields) {
      if (type !== "number" || form[name] === "" || form[name] == null) continue;
      const v = Number(form[name]);
      if (!Number.isFinite(v)) { setError(`${label}: أدخل رقمًا صحيحًا`); return; }
      if (v < 0) { setError(`${label}: لا يقبل قيمة سالبة`); return; }
      if (name !== "exchange_rate" && /(rate|percent)/.test(name) && v > 100) {
        setError(`${label}: النسبة بين 0 و100`); return; }
    }
    if (entity.endpoint === "fiscal-years" && form.start_date && form.end_date &&
        form.end_date < form.start_date) {
      setError("تاريخ نهاية السنة المالية قبل بدايتها"); return; }
    if (entity.endpoint === "currencies" && !(Number(form.exchange_rate) > 0)) {
      setError("سعر الصرف يجب أن يكون أكبر من صفر"); return; }
    if (entity.endpoint === "medicines") {
      const structureError = validateMedicineStructure(form);
      if (structureError) { setError(structureError); return; }
    }
    if (entity.endpoint === "insured-persons" &&
        Number(form.insurance_rate || 0) + Number(form.company_rate || 0) > 100) {
      setError("مجموع نسبة التأمين ونسبة الشركة أكبر من 100%"); return; }
    if (entity.endpoint === "account-balances" && allRows.some((r) =>
        r.id !== editing.id && Number(r.account) === Number(form.account) &&
        Number(r.fiscal_year) === Number(form.fiscal_year) &&
        Number(r.currency) === Number(form.currency))) {
      setError("يوجد رصيد مسجل لهذا الحساب في نفس السنة والعملة — عدّله بدل إضافة رصيد مكرر"); return; }
    if (entity.endpoint === "user-permissions" && allRows.some((r) =>
        r.id !== editing.id && Number(r.user) === Number(form.user) &&
        Number(r.permission) === Number(form.permission))) {
      setError("هذه الصلاحية مسندة لهذا المستخدم من قبل"); return; }
    if (entity.endpoint === "journal-lines") {
      const d = Number(form.debit || 0), c = Number(form.credit || 0);
      if ((d > 0) === (c > 0)) {
        setError("اكتب المبلغ في «مدين» أو «دائن» فقط، ولا تتركهما صفرًا معًا"); return; }
    }
    if (isJournal) {
      if (linesLoading) { setError("انتظر تحميل سطور القيد"); return; }
      const d = lines.reduce((t, l) => t + Number(l.debit || 0), 0);
      const c = lines.reduce((t, l) => t + Number(l.credit || 0), 0);
      if (lines.length < 2 || lines.some((l) => !l.account ||
          (Number(l.debit || 0) > 0) === (Number(l.credit || 0) > 0))) {
        setError("القيد يحتاج سطرين على الأقل، وكل سطر مدين أو دائن فقط"); return; }
      if (!Number.isFinite(d) || !Number.isFinite(c) ||
          lines.some((l) => [l.debit, l.credit].some((v) => v !== "" && v != null && (!Number.isFinite(Number(v)) || Number(v) < 0)))) {
        setError("سطور القيد: أدخل مبالغ صحيحة غير سالبة"); return; }
      if (!(d > 0) || Math.abs(d - c) > 0.005) {
        setError(`القيد غير متوازن: المدين ${fmtMoney(d)} والدائن ${fmtMoney(c)}`); return; }
    }
    if (lineCfg) {
      if (linesLoading) { setError("انتظر تحميل بنود الفاتورة"); return; }
      if (!lines.length || lines.some((l) => !l.item ||
          !Number.isFinite(Number(l.quantity)) || !(Number(l.quantity) > 0) ||
          !Number.isFinite(Number(l.price)) || !(Number(l.price) >= 0) || l.price === "" ||
          [l.tax, l.sale_price].some((v) => v != null && v !== "" && (!Number.isFinite(Number(v)) || Number(v) < 0)) ||
          !Number.isFinite(Number(l.quantity) * Number(l.price)))) {
        setError("أضف بندًا واحدًا على الأقل: اختر البند واكتب كمية أكبر من صفر وسعرًا");
        return; }
      if (Number(form.discount || 0) > invoiceTotals(entity.endpoint, lines, form).subtotal +
          invoiceTotals(entity.endpoint, lines, form).tax) {
        setError("الخصم أكبر من إجمالي البنود"); return; }
      if (Number(form.paid_amount || 0) > invoiceTotals(entity.endpoint, lines, form).net) {
        setError("المدفوع أكبر من صافي الفاتورة"); return; }
    }
    const pharmacyCounted = (row) => Boolean(row) && row.is_active !== false &&
      (!String(row?.status || "").trim() ||
       String(row.status).trim() === "مصروفة");
    if (entity.endpoint === "pharmacy-invoices" && pharmacyCounted(form)) {
      const catalog = optionsCache.get("medicines") || pageCache.get("medicines") ||
        listOf(await request(`/medicines/?page_size=500`));
      const requested = new Map(), available = new Map();
      for (const line of lines) {
        const med = catalog.find((r) => r.id === Number(line.item));
        requested.set(Number(line.item),
          (requested.get(Number(line.item)) || 0) +
            lineStockPackets(med, line.quantity, line.unit));
      }
      for (const med of catalog) available.set(med.id, Number(med.quantity || 0));
      if (editing.id && pharmacyCounted(editing))
        for (const line of originalLinesRef.current) {
          const med = catalog.find((r) => r.id === Number(line.medicine));
          available.set(Number(line.medicine),
            (available.get(Number(line.medicine)) || 0) +
              lineStockPackets(med, line.quantity, line.unit));
        }
      for (const [medicineId, qty] of requested) {
        const med = catalog.find((r) => r.id === medicineId);
        if (qty > (available.get(medicineId) || 0) + 0.000001) {
          setError(`المخزون لا يكفي لصرف «${med?.name_ar || medicineId}»: المتاح ${med ? formatStock(med) : available.get(medicineId) || 0} والمطلوب ${Math.round(qty * 10000) / 10000} باكت`);
          return;
        }
      }
    }
    if (entity.endpoint === "pharmacy-invoice-items") {
      const [invoices, catalog] = await Promise.all([
        optionsCache.get("pharmacy-invoices") || pageCache.get("pharmacy-invoices") ||
          listOf(await request(`/pharmacy-invoices/?page_size=500`)),
        optionsCache.get("medicines") || pageCache.get("medicines") ||
          listOf(await request(`/medicines/?page_size=500`))]);
      const parent = invoices.find((r) => r.id === Number(form.invoice));
      if (pharmacyCounted(parent)) {
        const med = catalog.find((r) => r.id === Number(form.medicine));
        const oldParent = invoices.find((r) => r.id === Number(editing.invoice));
        const available = Number(med?.quantity || 0) +
          (editing.id && pharmacyCounted(oldParent) &&
           Number(editing.medicine) === Number(form.medicine)
            ? lineStockPackets(med, editing.quantity, editing.unit) : 0);
        const wanted = lineStockPackets(med, form.quantity, form.unit);
        if (wanted > available + 0.000001) {
          setError(`المخزون لا يكفي لصرف «${med?.name_ar || form.medicine}»: المتاح ${med ? formatStock(med) : available} والمطلوب ${form.quantity} ${form.unit || "باكت"}`);
          return;
        }
      }
    }
    if (["lab-results", "radiology-results"].includes(entity.endpoint)) {
      const reqEp = entity.endpoint === "lab-results"
        ? "lab-requests" : "radiology-requests";
      const reqs = optionsCache.get(reqEp) || pageCache.get(reqEp) ||
        listOf(await request(`/${reqEp}/?page_size=500`));
      const req = reqs.find((r) => r.id === Number(form.request));
      if (!req || !paymentConfirmed(req)) {
        setError("لا يمكن إدخال نتيجة قبل تأكيد دفع الطلب من شاشة سير العمل");
        return;
      }
    }
    const workflowError = validateWorkflow(entity.endpoint, form);
    if (workflowError) { setError(workflowError); return; }
    const payError = validatePayment(entity.endpoint, form);
    if (payError) { setError(payError); return; }
    const dupError = validateDuplicateName(entity.endpoint, allRows,
      { ...form, id: editing?.id });
    if (dupError) { setError(dupError); return; }
    if (entity.endpoint === "patients") {
      const patientError = validatePatient(allRows, { ...form, id: editing?.id });
      if (patientError) { setError(patientError); return; }
    }
    const clinicError = validateClinicDoctor(entity.endpoint, form,
      optionsCache.get("doctors") || pageCache.get("doctors") || [],
      optionsCache.get("clinics") || pageCache.get("clinics") || []);
    if (clinicError) { setError(clinicError); return; }
    const body = cleanPaymentBody(entity.endpoint, { ...form });
    // Computed display-only medicine prices/stock are never stored.
    for (const name of ["carton_price", "strip_price", "pill_price",
                        "half_pill_price", "stock_breakdown"]) delete body[name];
    for (const [name, , type] of entity.fields) {
      if (body[name] === "") {
        if (type === "number") body[name] = "0";
        else if (type === "select") delete body[name];
        else if (["text", "textarea"].includes(type)) body[name] = "";
        else body[name] = null;
      }
      if (name === "password" && !body[name]) delete body[name];
    }
    // Auto codes/numbers: generated here (and again by DB/Django), never typed.
    const relRows = async (ep) => optionsCache.get(ep) || pageCache.get(ep) ||
      listOf(await request(`/${ep}/?page_size=500`).catch(() => ({results: []})));
    if (entity.endpoint === "account-balances") {
      const chart = await relRows("chart-accounts");
      const account = chart.find((r) => r.id === Number(body.account));
      if (!account || Number(account.level) !== 6) {
        setError("الأرصدة تُدخل فقط على حسابات المستوى السادس (الحسابات الفرعية الأخيرة)"); return; }
      const debit = Number(body.debit || 0), credit = Number(body.credit || 0);
      if ((debit > 0) === (credit > 0)) {
        setError("اكتب المبلغ في «مدين» أو «دائن» فقط، ولا تتركهما صفرًا معًا"); return; }
    }
    if (entity.endpoint === "journal-lines") {
      const chart = await relRows("chart-accounts");
      const account = chart.find((r) => r.id === Number(body.account));
      if (!account || Number(account.level) !== 6) {
        setError("سطور القيود تُدخل فقط على حسابات المستوى السادس (الحسابات الفرعية الأخيرة)"); return; }
    }
    if (!editing.id) {
      if (entity.endpoint === "chart-accounts") {
        const parent = allRows.find((r) => r.id === Number(body.parent)) || null;
        if (parent && Number(parent.level) >= 6) {
          setError("لا يمكن الإضافة تحت حساب من المستوى السادس — هو آخر مستوى"); return; }
        body.code = nextChartCode(allRows, parent);
        body.level = parent ? Number(parent.level) + 1 : 1;
        if (parent && !body.nature) body.nature = parent.nature;
      } else if (entity.fields.some(([n]) => n === "code")) {
        if (["customers","insurance-companies"].includes(entity.endpoint)) {
          const chart = await relRows("chart-accounts");
          body.code = chart.find((r) => r.id === Number(body.account))?.code || "";
        } else body.code = entity.endpoint === "fiscal-years" && body.name
          ? String(body.name).trim() : nextSeq(allRows, "code", PREFIX[entity.endpoint] || "REC");
      }
      if (["items","lab-tests","medicines"].includes(entity.endpoint))
        body.barcode = nextSeq(allRows, "barcode", {items:"ITM-BC","lab-tests":"LAB-BC",medicines:"MED-BC"}[entity.endpoint]);
      if (entity.endpoint === "purchase-invoices") body.invoice_no = body.code;
      if (entity.endpoint === "journal-entries") body.reference = body.code;
      if (entity.endpoint === "permissions") body.program_name = body.code.toLowerCase().replaceAll("-", "_");
      if (entity.endpoint === "bookings")
        body.entry_number = Math.max(0, ...allRows.filter((r) => r.booking_date === body.booking_date).map((r) => Number(r.entry_number || 0))) + 1;
      if (entity.endpoint === "lab-request-items")
        body.barcode = (await relRows("lab-tests")).find((r) => r.id === Number(body.test))?.barcode || "";
      if (entity.endpoint === "pharmacy-invoice-items")
        body.barcode = (await relRows("medicines")).find((r) => r.id === Number(body.medicine))?.barcode || "";
    } else {
      for (const name of AUTO_NAMES) if (!["net_amount","remaining_amount"].includes(name)) delete body[name];
      if (["customers","insurance-companies"].includes(entity.endpoint)) {
        const chart = await relRows("chart-accounts");
        body.code = chart.find((r) => r.id === Number(body.account))?.code || editing.code;
      }
      if (entity.endpoint === "lab-request-items")
        body.barcode = (await relRows("lab-tests")).find((r) => r.id === Number(body.test))?.barcode || editing.barcode || "";
      if (entity.endpoint === "pharmacy-invoice-items")
        body.barcode = (await relRows("medicines")).find((r) => r.id === Number(body.medicine))?.barcode || editing.barcode || "";
    }
    if (lineCfg) {
      const t = invoiceTotals(entity.endpoint, lines, body);
      if (entity.endpoint === "bookings") {
        body.amount = t.subtotal; body.net_amount = t.net;
        body.clinic = Number(lines[0].item);
      } else if (entity.endpoint === "radiology-requests") {
        body.price = t.subtotal; body.net_amount = t.net;
        body.remaining_amount = Math.max(0, t.net - Number(body.paid_amount || 0));
        body.service = Number(lines[0].item);
      } else {
        body.total_amount = t.subtotal; body.net_amount = t.net;
        if (entity.endpoint === "purchase-invoices") body.tax = t.tax;
      }
      if ("paid_amount" in body && !(Number(body.paid_amount) > 0) &&
          ["نقدًا", "محفظة"].includes(body.payment_type) &&
          body.payment_confirmed === true)
        body.paid_amount = t.net;
      if (entity.endpoint === "radiology-requests")
        body.remaining_amount = Math.max(0, t.net - Number(body.paid_amount || 0));
      if (lineCfg.markerField)
        body[lineCfg.markerField] =
          `${stripLinesMarker(body[lineCfg.markerField])} ${encodeLinesMarker(lines)}`.trim();
    }
    if (entity.endpoint === "journal-entries") {
      const ep = SOURCE_TYPES[body.source_type];
      body.description = String(body.description || "")
        .replace(/\s*\[مصدر\s+[a-z-]+#\d+\]/g, "").trim();
      if (ep && Number(body.source_id) > 0)
        body.description = `${body.description} [مصدر ${ep}#${body.source_id}]`.trim();
    }
    if (entity.endpoint === "chart-accounts" && editing.id &&
        Number(body.parent || 0) !== Number(editing.parent || 0)) {
      if (allRows.some((r) => Number(r.parent) === Number(editing.id))) {
        setError("لا يمكن نقل حساب له حسابات فرعية — انقل الفرعية أولًا حتى لا تختل الأرقام والمستويات"); return; }
      const parent = allRows.find((r) => r.id === Number(body.parent)) || null;
      if (parent && Number(parent.level) >= 6) {
        setError("لا يمكن النقل تحت حساب من المستوى السادس"); return; }
      body.code = nextChartCode(allRows.filter((r) => r.id !== editing.id), parent);
      body.level = parent ? Number(parent.level) + 1 : 1;
    }
    if (entity.endpoint === "permissions" && editing.id && body.parent) {
      let cur = allRows.find((r) => r.id === Number(body.parent));
      const seen = new Set();
      while (cur && !seen.has(cur.id)) {
        if (cur.id === editing.id) { setError("لا يمكن أن تكون الصلاحية أبًا لنفسها أو لأحد أبنائها"); return; }
        seen.add(cur.id);
        cur = allRows.find((r) => r.id === Number(cur.parent));
      }
    }
    if (isJournal && SOURCE_TYPES[body.source_type] && Number(body.source_id) > 0) {
      const srcRows = await relRows(SOURCE_TYPES[body.source_type]);
      if (!srcRows.some((r) => r.id === Number(body.source_id))) {
        setError("رقم المصدر غير موجود في مستندات هذا النوع — تحقق من الرقم"); return; }
    }
    delete body.user_number;
    if (AUTO_JOURNAL_DOCS[entity.endpoint]) {
      try {
        planAutoJournal(entity.endpoint,
          { ...editing, ...body, id: editing.id || 0 },
          await autoJournalRefs());
      } catch (err) { setError(err.message); return; }
    }
    const isEdit = Boolean(editing.id);
    const prevRows = allRows, prevEditing = editing;
    const tempId = isEdit ? editing.id : -Date.now();
    const optimistic = { ...(isEdit ? editing : {}), ...body, id: tempId };
    for (const [name, , type, extra] of entity.fields) {
      if (type !== "relation") continue;
      const target = (optionsCache.get(extra) || [])
        .find((r) => r.id === Number(body[name]));
      if (target) optimistic[`${name}_label`] = labelOf(target);
    }
    setAllRows((rs) => { const n=isEdit
      ? rs.map((r) => (r.id === tempId ? optimistic : r))
      : [optimistic, ...rs]; pageCache.set(entity.endpoint,n); return n; });
    setSaving(true);
    try {
      const saved = isEdit
        ? await request(`/${entity.endpoint}/${editing.id}/`,
                        { method: "PATCH", body: JSON.stringify(body) })
        : await request(`/${entity.endpoint}/`,
                        { method: "POST", body: JSON.stringify(body) });
      if (lineCfg && saved?.id) {
        const catalog = optionsCache.get(lineCfg.catalog) ||
          listOf(await childRequest(`/${lineCfg.catalog}/?page_size=500`)
            .catch(() => ({ results: [] })) || { results: [] });
        for (const id of deletedLineIds)
          await childRequest(`/${lineCfg.child}/${id}/`, { method: "DELETE" },
            Boolean(lineCfg.markerField));
        for (const line of lines) {
          const found = catalog.find((c) => c.id === Number(line.item));
          const payload = { [lineCfg.parent]: saved.id,
            [lineCfg.item]: Number(line.item),
            quantity: Number(line.quantity),
            [lineCfg.priceKey]: Number(line.price) };
          if (entity.endpoint === "purchase-invoices") {
            payload.sale_price = Number(line.sale_price ?? line.raw?.sale_price ?? found?.sale_price ?? 0);
            payload.tax = Number(line.tax ?? line.raw?.tax ?? 0);
          }
          if (["lab-requests", "pharmacy-invoices"].includes(entity.endpoint))
            payload.barcode = found?.barcode || line.raw?.barcode || "";
          if (entity.endpoint === "pharmacy-invoices")
            payload.unit = line.unit || "باكت";
          if (line.id)
            await childRequest(`/${lineCfg.child}/${line.id}/`,
              { method: "PATCH", body: JSON.stringify(payload) },
              Boolean(lineCfg.markerField));
          else
            await childRequest(`/${lineCfg.child}/`,
              { method: "POST", body: JSON.stringify(payload) },
              Boolean(lineCfg.markerField));
        }
        pageCache.delete(lineCfg.child); optionsCache.delete(lineCfg.child);
        rowsCache.delete(lineCfg.child);
        if (["pharmacy-invoices", "purchase-invoices"].includes(entity.endpoint)) {
          pageCache.delete(lineCfg.catalog); optionsCache.delete(lineCfg.catalog);
          rowsCache.delete(lineCfg.catalog);
        }
      }
      if (isJournal && saved?.id) {
        for (const id of deletedLineIds)
          await childRequest(`/journal-lines/${id}/`, { method: "DELETE" });
        for (const line of lines) {
          const payload = { entry: saved.id, account: Number(line.account),
            debit: Number(line.debit || 0), credit: Number(line.credit || 0),
            note: line.note || "" };
          if (line.id)
            await childRequest(`/journal-lines/${line.id}/`,
              { method: "PATCH", body: JSON.stringify(payload) });
          else
            await childRequest(`/journal-lines/`,
              { method: "POST", body: JSON.stringify(payload) });
        }
        pageCache.delete("journal-lines"); optionsCache.delete("journal-lines");
        rowsCache.delete("journal-lines");
      }
      // Standalone line screens: recalculate the parent header so totals
      // never go stale, and re-post its automatic journal entry.
      let journalError = null;
      if (CHILD_PARENT[entity.endpoint]) {
        const parentId = Number(saved?.[CHILD_PARENT[entity.endpoint][1]] ||
          body[CHILD_PARENT[entity.endpoint][1]]);
        try { await recalcParentDoc(entity.endpoint, parentId); }
        catch (err) { journalError = err; }
      }
      // Automatic balanced journal entry for the saved document itself:
      // created once, updated on re-save, removed when cancelled/zero.
      if (AUTO_JOURNAL_DOCS[entity.endpoint] && saved?.id) {
        try { await syncDocJournal(entity.endpoint, { ...body, ...saved }); }
        catch (err) { journalError = err; }
      }
      // Connected routing: a new doctor order moves the booking to that
      // department; a saved result marks the request executed and sends
      // the patient back to the doctor.
      try {
        if (!isEdit && ORDER_ENDPOINTS.includes(entity.endpoint) &&
            saved?.booking) {
          await request(`/bookings/${saved.booking}/`, { method: "PATCH",
            body: JSON.stringify({
              status: bookingStatusAfterOrder(entity.endpoint) }) });
          pageCache.delete("bookings"); optionsCache.delete("bookings");
          rowsCache.delete("bookings");
        }
        if (["lab-results", "radiology-results"].includes(entity.endpoint) &&
            saved?.request) {
          const reqEp = entity.endpoint === "lab-results"
            ? "lab-requests" : "radiology-requests";
          const reqs = listOf(await request(`/${reqEp}/?page_size=500`));
          const req = reqs.find((r) => r.id === Number(saved.request));
          await request(`/${reqEp}/${saved.request}/`, { method: "PATCH",
            body: JSON.stringify({ status: "نُفّذ",
              payment_confirmed: true }) });
          if (req?.booking)
            await request(`/bookings/${req.booking}/`, { method: "PATCH",
              body: JSON.stringify({ status: "عودة للطبيب" }) });
          for (const ep of [reqEp, "bookings"]) {
            pageCache.delete(ep); optionsCache.delete(ep);
            rowsCache.delete(ep);
          }
        }
      } catch (err) { journalError = journalError || err; }
      setAllRows((rs) => { const n=rs.map((r) =>
        r.id === tempId ? { ...optimistic, ...saved } : r);
        pageCache.set(entity.endpoint,n); return n; });
      if (optionsCache.has(entity.endpoint))
        optionsCache.set(entity.endpoint, isEdit
          ? optionsCache.get(entity.endpoint).map((r) => r.id === saved.id ? { ...r, ...saved } : r)
          : [saved, ...optionsCache.get(entity.endpoint)]);
      if (journalError) {
        // The document itself is saved; keep the form open so re-saving
        // retries the (idempotent) journal posting.
        setError(`حُفظ المستند لكن تعذر إنشاء/تحديث القيد التلقائي: ${journalError.message} — أعد حفظ المستند لإعادة المحاولة`);
        return;
      }
      setEditing(null);
      setError("");
      notify(isEdit ? "تم حفظ التعديل" : "تمت الإضافة");
    } catch (err) {
      setAllRows(prevRows); pageCache.set(entity.endpoint,prevRows);
      setEditing(prevEditing);
      setError(err.message);
    } finally { setSaving(false); }
  };

  const remove = async (row) => {
    // In-page two-step confirm: native confirm() is suppressed in some
    // in-app browsers, which made the delete button look dead.
    if (confirmDeleteId !== row.id) {
      setConfirmDeleteId(row.id);
      setTimeout(() => setConfirmDeleteId((id) => id === row.id ? null : id), 5000);
      return;
    }
    setConfirmDeleteId(null);
    const prevRows = allRows;
    let removedJournal = 0;
    setAllRows((rs) => { const n=rs.filter((r) => r.id !== row.id);
      pageCache.set(entity.endpoint,n); return n; });
    try {
      // The linked journal entry goes first: if the document delete then
      // fails (related records), re-saving the document recreates its
      // entry, instead of leaving an orphan posted entry in the GL.
      if (AUTO_JOURNAL_DOCS[entity.endpoint])
        removedJournal = await removeDocJournal(entity.endpoint, row.id);
      await request(`/${entity.endpoint}/${row.id}/`, { method: "DELETE" });
      if (optionsCache.has(entity.endpoint))
        optionsCache.set(entity.endpoint,
          optionsCache.get(entity.endpoint).filter((r) => r.id !== row.id));
      rowsCache.delete(entity.endpoint);
      const stockEp = { "pharmacy-invoices": "medicines",
        "pharmacy-invoice-items": "medicines",
        "purchase-invoices": "items",
        "purchase-invoice-items": "items" }[entity.endpoint];
      if (stockEp) { pageCache.delete(stockEp);
        optionsCache.delete(stockEp); rowsCache.delete(stockEp); }
      const childEp = { "pharmacy-invoices": "pharmacy-invoice-items",
        "purchase-invoices": "purchase-invoice-items" }[entity.endpoint];
      if (childEp) { pageCache.delete(childEp);
        optionsCache.delete(childEp); rowsCache.delete(childEp); }
      if (CHILD_PARENT[entity.endpoint]) {
        const parentId = Number(row[CHILD_PARENT[entity.endpoint][1]]);
        try { await recalcParentDoc(entity.endpoint, parentId); }
        catch (err) {
          setError(`حُذف البند لكن تعذر تحديث إجمالي/قيد المستند الأب: ${err.message} — أعد حفظ المستند الأب لإعادة المحاولة`);
          return;
        }
      }
      notify("تم الحذف");
    } catch (err) {
      setAllRows(prevRows); pageCache.set(entity.endpoint,prevRows);
      setError(removedJournal
        ? `${err.message} — حُذف القيد المرتبط قبل محاولة حذف المستند؛ أعد حفظ المستند لإعادة إنشاء قيده التلقائي`
        : err.message);
    }
  };

  const cell = (row, [name, , type]) => {
    if (entity.endpoint === "medicines") {
      const prices = medicinePrices(row);
      if (name === "carton_price") return prices.carton;
      if (name === "strip_price") return prices.strip;
      if (name === "pill_price") return prices.pill;
      if (name === "half_pill_price") return prices.halfPill;
      if (name === "stock_breakdown") return formatStock(row);
      if (name === "strips_per_packet" && row[name] == null)
        return row.unit_contains ?? "—";
    }
    if (type === "relation") return row[`${name}_label`] || "—";
    const value = row[name];
    if (typeof value === "boolean") {
      if (name === "is_posted") return value ? "مرحّل" : "غير مرحّل";
      if (name === "is_closed") return value ? "مغلقة" : "مفتوحة";
      if (name === "is_staff") return value ? "موظف إدارة" : "مستخدم";
      if (name.startsWith("can_")) return value ? "مسموح" : "غير مسموح";
      return value ? "نشط" : "غير نشط";
    }
    if (value != null && value !== "" && !Number.isNaN(Number(value)) &&
        ["debit","credit"].includes(name))
      return Number(value).toLocaleString("en-US");
    return value ?? "—";
  };

  return (
    <section>
      <div className="page-head">
        <div className="page-title">
          <span className="page-ic" aria-hidden="true">{iconOf(entity.endpoint)}</span>
          <div><h1>{entity.title}</h1><p>{rows.length} سجل</p></div>
        </div>
        <div className="page-actions">
          <button type="button" className="back-btn" onClick={onBack} aria-label="رجوع للشاشة السابقة">
            <span aria-hidden="true">→</span> رجوع
          </button>
          <button className="primary" onClick={() => openForm(null)}>
            {entity.endpoint === "account-balances" ? "＋ إضافة رصيد" : "＋ إضافة"}
          </button>
        </div>
      </div>
      {entity.endpoint === "account-balances" && (
        <div className="page-help">من هنا تدخل أرصدة الحسابات: اضغط «إضافة رصيد»، ثم اختر حسابًا من المستوى السادس فقط والسنة المالية 2026 والعملة (YER / SAR / USD)، واكتب المبلغ في «مدين» أو «دائن» فقط، ثم احفظ. الأرصدة النموذجية الموجودة قابلة للتعديل والحذف.</div>)}
      {entity.endpoint === "patients" && (
        <div className="page-help">لكل مريض رقم أساسي واحد ثابت (مثل PAT-0001) لا يتغير، وكل زيارة جديدة تُضاف على نفس ملفه. ابحث بالرقم الأساسي أو رقم الهوية أو الهاتف، واضغط «السجل» لعرض تاريخه كاملًا وطباعته. النظام يمنع إنشاء ملف ثانٍ لنفس الشخص.</div>)}
      {error && <div className="alert">{error}</div>}
      <SearchInput initial={initialSearch} onSearch={onSearch} />
      <div className="card table-wrap">
        <table>
          <thead>
            <tr>
              {columns.map(([name, label]) => <th key={name}>{label}</th>)}
              <th>الإجراء</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, visible).map((row) => (
              <tr key={row.id}>
                {columns.map((field) => (
                  <td key={field[0]} style={entity.endpoint === "chart-accounts" && field[0] === "name" ? {paddingInlineStart: `${8 + (Number(row.level||1)-1)*18}px`} : undefined}>{field[2] === "checkbox" ? <span className={`badge ${row[field[0]] ? "on" : "off"}`}><i/>{cell(row, field)}</span> : String(cell(row, field))}</td>))}
                <td className="actions">
                  {(SOURCE_ENDPOINTS.includes(entity.endpoint) ||
                    ["journal-entries", "chart-accounts"].includes(entity.endpoint)) && (
                    <button onClick={() => onTrace(entity.endpoint, row)}
                            title="الأثر في الأستاذ العام والتتبع">📊 تتبع</button>)}
                  {entity.endpoint === "journal-entries" && sourceEndpointOf(row) && (
                    <button onClick={() => onTrace("source", row)}
                            title="فتح المستند المصدر">↩ المصدر</button>)}
                  {entity.endpoint === "patients" && (
                    <button onClick={() => openHistory(row)}
                            title="سجل الزيارات والتاريخ الكامل">🗂 السجل</button>)}
                  <button onClick={() => openForm(row)}>✏️ تعديل</button>
                  <button className="danger" onClick={() => remove(row)}>
                    {confirmDeleteId === row.id ? "⚠️ تأكيد الحذف؟" : "🗑️ حذف"}
                  </button>
                </td>
              </tr>
            ))}
            {loading && !rows.length && [1,2,3,4,5].map(i=>(
              <tr key={i} className="skel-row"><td colSpan={columns.length+1}><span className="skel"/></td></tr>))}
            {!loading && !rows.length && (
              <tr><td colSpan={columns.length + 1} className="empty">
                لا توجد سجلات بعد — اضغط «إضافة» للبدء
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > visible && (
        <button className="primary" onClick={() => setVisible((v) => v + 200)}>
          عرض المزيد ({rows.length - visible} متبقي)
        </button>)}
      {history && createPortal(
        <div className="overlay" onClick={(e) => e.target === e.currentTarget && setHistory(null)}>
          <div className="modal card patient-history">
            <div className="modal-head">
              <h2>🗂 سجل المريض — {history.patient.code} {history.patient.name_ar}</h2>
              <button type="button" className="back-btn no-print" onClick={() => setHistory(null)}>
                <span aria-hidden="true">→</span> رجوع</button>
            </div>
            <p className="history-meta">
              الرقم الأساسي: <b>{history.patient.code}</b>
              {history.patient.national_id ? ` · الهوية: ${history.patient.national_id}` : ""}
              {history.patient.phone ? ` · الهاتف: ${history.patient.phone}` : ""}
              {history.patient.birth_date ? ` · الميلاد: ${history.patient.birth_date}` : ""}
              {history.patient.blood_type ? ` · الفصيلة: ${history.patient.blood_type}` : ""}
            </p>
            {!history.timeline ? <p>جارٍ تحميل السجل…</p> : <>
              <p className="history-meta">
                الزيارات: <b>{timelineTotals(history.timeline).visits}</b> ·
                إجمالي الحركات: <b>{fmtMoney(timelineTotals(history.timeline).amount)}</b> ·
                المدفوع: <b>{fmtMoney(timelineTotals(history.timeline).paid)}</b> ·
                المتبقي: <b>{fmtMoney(timelineTotals(history.timeline).amount - timelineTotals(history.timeline).paid)}</b>
              </p>
              <div className="timeline">
                {history.timeline.map((t, i) => (
                  <div className="timeline-item" key={i}>
                    <div className="timeline-date">{t.date || "—"}</div>
                    <div className="timeline-body">
                      <b>{t.kind}</b>{t.code ? ` · ${t.code}` : ""}
                      {t.title ? <div>{t.title}</div> : null}
                      {t.detail ? <div className="muted">{t.detail}</div> : null}
                      {t.status ? <span className="badge on"><i/>{t.status}</span> : null}
                      {t.amount ? <span> الصافي {fmtMoney(t.amount)} · المدفوع {fmtMoney(t.paid)}</span> : null}
                    </div>
                  </div>))}
                {!history.timeline.length &&
                  <p className="empty">لا زيارات بعد — أول حجز لهذا الرقم سيظهر هنا ويتراكم فوقه كل جديد.</p>}
              </div>
              <div className="form-actions no-print">
                <button type="button" className="primary" onClick={() => window.print()}>🖨 طباعة السجل / PDF</button>
                <button type="button" onClick={() => setHistory(null)}>إغلاق</button>
              </div>
            </>}
          </div>
        </div>, document.querySelector(".layout") || document.body)}
      {editing && createPortal(
        <div className="overlay" onClick={(e) => e.target === e.currentTarget && setEditing(null)}>
          <form className="modal card" onSubmit={save} onFocusCapture={(e)=>{const el=e.target;setTimeout(()=>el.scrollIntoView?.({block:"center",behavior:"smooth"}),280);}}>
            <div className="modal-head">
              <h2>{iconOf(entity.endpoint)} {editing.id ? `تعديل — ${entity.title}` : `إضافة — ${entity.title}`}</h2>
              <button type="button" className="back-btn" onClick={() => setEditing(null)} aria-label="رجوع لقائمة السجلات">
                <span aria-hidden="true">→</span> رجوع
              </button>
            </div>
            {error && <div className="alert" role="alert">{error}</div>}
            <div className="form-grid">
              {entity.fields
                .filter(([name]) => !lineCfg?.hide.includes(name) &&
                  visibleField(entity.endpoint, name, form))
                .map((field) => (
                <Field key={field[0]} field={field} value={form[field[0]]}
                       onChange={onFieldChange} endpoint={entity.endpoint}
                       editing={editing} form={form} />
              ))}
              {lineCfg && (
                <InvoiceLines endpoint={entity.endpoint} lines={lines}
                              setLines={onLinesChange} form={form}
                              loading={linesLoading} />)}
              {isJournal && (
                <JournalLines lines={lines} setLines={onLinesChange}
                              loading={linesLoading} />)}
            </div>
            <div className="modal-actions">
              <button type="submit" className="primary"
                      disabled={saving || Boolean((lineCfg || isJournal) && linesLoading)}>
                {saving ? "جارٍ الحفظ…" : "حفظ"}</button>
              <button type="button" className="back-btn" onClick={() => setEditing(null)}><span aria-hidden="true">→</span> رجوع</button>
            </div>
          </form>
        </div>, document.querySelector(".layout") || document.body)}
    </section>
  );
}

// Consistent line icons for the reports screen (same stroke, same optical size).
function ReportIcon({ name }) {
  const paths = {
    chart: <><path d="M4 20h16" /><path d="M7 20v-6M12 20V5M17 20v-9" /></>,
    trial: <><path d="M12 4v15M7.5 20h9M12 6.5H5.5M12 6.5h6.5" /><path d="m5.5 6.5-2.3 5.6a3.4 3.4 0 0 0 4.6 0L5.5 6.5Zm13 0-2.3 5.6a3.4 3.4 0 0 0 4.6 0l-2.3-5.6Z" /></>,
    statement: <><rect x="6" y="3" width="12" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
    gl: <><path d="M12 6.5C10 5 7.2 4.4 4.5 4.5v14c2.7-.1 5.5.5 7.5 2 2-1.5 4.8-2.1 7.5-2v-14c-2.7-.1-5.5.5-7.5 2Z" /><path d="M12 6.5v14" /></>,
    journal: <><rect x="5.5" y="3" width="13" height="18" rx="2" /><path d="M9.5 3v18M12.5 8h3.5M12.5 12h3.5M12.5 16h2" /></>,
    trace: <><path d="M10.5 13.5a4.5 4.5 0 0 0 6.4 0l2.1-2.1a4.5 4.5 0 0 0-6.4-6.4l-1 1" /><path d="M13.5 10.5a4.5 4.5 0 0 0-6.4 0L5 12.6a4.5 4.5 0 0 0 6.4 6.4l1-1" /></>,
    back: <><path d="M4.5 12h15" /><path d="m13.5 6 6 6-6 6" /></>,
    print: <><path d="M7 8V3.5h10V8" /><path d="M7 17H4.5V8h15v9H17" /><rect x="7" y="14" width="10" height="6.5" rx="1" /></>,
    download: <><path d="M12 3.5v11M7 10l5 5 5-5" /><path d="M4.5 20.5h15" /></>,
    balance: <><path d="M4 21h16M6 21v-9M10 21v-9M14 21v-9M18 21v-9" /><path d="m3 12 9-7 9 7H3Z" /></>,
    booking: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4M8 15h3M8 18h5" /></>,
    lab: <><path d="M10 3h4M11 3v6l-5.5 9A2.4 2.4 0 0 0 7.6 21h8.8a2.4 2.4 0 0 0 2.1-3L13 9V3" /><path d="M8.5 15h7" /></>,
    pharmacy: <><path d="M12 4v16M4 12h16" /><rect x="4" y="4" width="16" height="16" rx="4" /></>,
    invoice: <><path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21Z" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
    patient: <><circle cx="12" cy="8" r="3.6" /><path d="M5 20c1.2-3.4 3.8-5 7-5s5.8 1.6 7 5" /></>,
    radiology: <><rect x="4" y="4" width="16" height="16" rx="3" /><circle cx="12" cy="12" r="3.2" /><path d="M12 4v3M12 17v3M4 12h3M17 12h3" /></>,
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {paths[name] || paths.chart}
    </svg>
  );
}

// ---- Accounting reports: statement / trial balance / GL rollup / journal /
// source traceability. Computed from opening balances + journal lines;
// only posted entries affect the GL unless the toggle is switched off.
function ReportsPage({ go, goEntity, trace, onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState(trace?.tab || "trial");
  const [currency, setCurrency] = useState("");
  const [fiscalYear, setFiscalYear] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [postedOnly, setPostedOnly] = useState(true);
  const [hideZero, setHideZero] = useState(true);
  const [accountId, setAccountId] = useState(trace?.accountId || "");
  const [entryId, setEntryId] = useState(trace?.entryId || "");
  const [sourceEp, setSourceEp] = useState(trace?.sourceEndpoint || "bookings");
  const [sourceId, setSourceId] = useState(trace?.sourceId || "");
  const [sourceSearch, setSourceSearch] = useState("");
  const [patientId, setPatientId] = useState(trace?.patientId || "");
  const [patientKind, setPatientKind] = useState(trace?.patientKind || "all");
  const [printMovement, setPrintMovement] = useState("");
  const [invDept, setInvDept] = useState("all");
  const [invPerson, setInvPerson] = useState("");
  const [invStatus, setInvStatus] = useState("all");
  const [invSearch, setInvSearch] = useState("");

  useEffect(() => {
    const eps = ["chart-accounts", "account-balances", "journal-entries",
      "journal-lines", "currencies", "fiscal-years", ...SOURCE_ENDPOINTS,
      "patients", "doctors", "clinics", "payment-methods",
      "lab-tests", "lab-request-items", "lab-results", "booking-items",
      "radiology-request-items",
      "medicines", "pharmacy-invoice-items",
      "radiology-services", "radiology-results",
      "suppliers", "items", "purchase-invoice-items"];
    const failed = [];
    Promise.all(eps.map((ep) => request(`/${ep}/?page_size=500`)
      .then((d) => [ep, listOf(d)]).catch(() => { failed.push(ep); return [ep, []]; })))
      .then((pairs) => {
        const out = Object.fromEntries(pairs);
        setData(out);
        if (failed.length) setError(`تعذر تحميل بعض بيانات التقارير (${failed.join("، ")}) — الأرقام قد تكون ناقصة، حدّث الصفحة`);
        if (!currency && out.currencies.length) setCurrency(String(out.currencies[0].id));
        if (!fiscalYear && out["fiscal-years"]?.length)
          setFiscalYear(String(out["fiscal-years"][out["fiscal-years"].length - 1].id));
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Label every report cell with its column name so mobile can show
  // comfortable stacked cards instead of a horizontally swiped table.
  useEffect(() => {
    document.querySelectorAll(".reports-page table").forEach((table) => {
      const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
      table.querySelectorAll("tbody tr").forEach((tr) => {
        [...tr.children].forEach((td, i) => td.setAttribute("data-label", heads[i] || ""));
      });
    });
  });

  const calc = useMemo(() => {
    if (!data) return null;
    const accounts = sortChart(data["chart-accounts"]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const entries = data["journal-entries"].filter((e) => e.is_active !== false);
    const entryById = new Map(entries.map((e) => [e.id, e]));
    const cur = currency ? Number(currency) : null;
    const inRange = (d) => (!from || (d || "") >= from) && (!to || (d || "") <= to);
    const entryOk = (e) => e && inRange(e.entry_date) &&
      (!cur || Number(e.currency) === cur) && (!postedOnly || e.is_posted);
    const per = new Map(accounts.map((a) => [a.id,
      { account: a, openD: 0, openC: 0, moveD: 0, moveC: 0 }]));
    for (const b of data["account-balances"]) {
      if (cur && Number(b.currency) !== cur) continue;
      if (fiscalYear && Number(b.fiscal_year) !== Number(fiscalYear)) continue;
      const r = per.get(Number(b.account)); if (!r) continue;
      r.openD += Number(b.debit || 0); r.openC += Number(b.credit || 0);
    }
    const lines = data["journal-lines"].filter((l) => entryOk(entryById.get(Number(l.entry))));
    for (const l of data["journal-lines"]) {
      const e = entryById.get(Number(l.entry));
      if (!e || (cur && Number(e.currency) !== cur) || (postedOnly && !e.is_posted)) continue;
      const r = per.get(Number(l.account)); if (!r) continue;
      if (from && (e.entry_date || "") < from) {
        r.openD += Number(l.debit || 0); r.openC += Number(l.credit || 0);
      } else if (inRange(e.entry_date)) {
        r.moveD += Number(l.debit || 0); r.moveC += Number(l.credit || 0);
      }
    }
    const finish = (r) => ({ ...r,
      net: (r.openD + r.moveD) - (r.openC + r.moveC),
      closeD: Math.max(0, (r.openD + r.moveD) - (r.openC + r.moveC)),
      closeC: Math.max(0, (r.openC + r.moveC) - (r.openD + r.moveD)) });
    const leafRows = accounts.filter((a) => Number(a.level) === 6)
      .map((a) => finish(per.get(a.id)));
    // GL rollup: add every account into its parent, deepest first.
    const roll = new Map(accounts.map((a) => [a.id, { ...per.get(a.id) }]));
    for (const a of [...accounts].sort((x, y) => (y.level || 0) - (x.level || 0))) {
      if (!a.parent || !roll.has(a.parent)) continue;
      const child = roll.get(a.id), parent = roll.get(a.parent);
      parent.openD += child.openD; parent.openC += child.openC;
      parent.moveD += child.moveD; parent.moveC += child.moveC;
    }
    const rollRows = accounts.map((a) => finish(roll.get(a.id)));
    const totals = leafRows.reduce((t, r) => ({
      openD: t.openD + r.openD, openC: t.openC + r.openC,
      moveD: t.moveD + r.moveD, moveC: t.moveC + r.moveC,
      closeD: t.closeD + r.closeD, closeC: t.closeC + r.closeC }),
      { openD: 0, openC: 0, moveD: 0, moveC: 0, closeD: 0, closeC: 0 });
    const descendants = (rootId) => {
      const out = new Set([Number(rootId)]);
      let grew = true;
      while (grew) { grew = false;
        for (const a of accounts)
          if (a.parent && out.has(a.parent) && !out.has(a.id)) { out.add(a.id); grew = true; } }
      return out;
    };
    return { accounts, byId, entries, entryById, lines, leafRows, rollRows,
             totals, descendants, per };
  }, [data, currency, fiscalYear, from, to, postedOnly]);

  if (!data) return <section><div className="page-help">جارٍ تحميل التقارير…</div>
    {error && <div className="alert">{error}</div>}</section>;
  const { accounts, byId, entries, entryById, lines, leafRows, rollRows, totals } = calc;
  const curCode = data.currencies.find((c) => c.id === Number(currency))?.code || "";
  const hasAmount = (r) => r.openD || r.openC || r.moveD || r.moveC;
  const openStatement = (id) => { setAccountId(String(id)); setTab("statement"); };
  const openEntry = (id) => { setEntryId(id); setTab("journal"); };
  const openSource = (entry) => {
    const src = sourceEndpointOf(entry); if (!src) return;
    const doc = (data[src.endpoint] || []).find((r) => r.id === src.id);
    goEntity(src.endpoint, doc?.code || String(src.id));
  };
  const sourceLabel = (entry) => {
    const src = sourceEndpointOf(entry); if (!src) return "يدوي";
    const doc = (data[src.endpoint] || []).find((r) => r.id === src.id);
    return `${ENTITIES[src.endpoint]?.title || src.endpoint}: ${doc ? labelOf(doc) : `#${src.id}`}`;
  };
  const entryLines = (id) => data["journal-lines"].filter((l) => l.entry === id);
  const entryTotals = (id) => entryLines(id).reduce((t, l) => ({
    d: t.d + Number(l.debit || 0), c: t.c + Number(l.credit || 0) }), { d: 0, c: 0 });

  const tabs = [
    ["balance-sheet", "balance", "الميزانية العمومية", "الأصول مقابل الخصوم ونتيجة النشاط"],
    ["trial", "trial", "ميزان المراجعة", "المدين والدائن في توازن"],
    ["statement", "statement", "كشف حساب", "الحركات والرصيد الجاري"],
    ["gl", "gl", "الأستاذ العام", "أرصدة مجمّعة لكل مستوى"],
    ["journal", "journal", "تقرير القيود", "حالة كل قيد وأثره"],
    ["trace", "trace", "تتبع المصدر", "من المستند إلى القيد"],
    ["invoices", "invoice", "فواتير العمليات", "كل عملية: قسم كامل أو فردي"],
    ["patient-statement", "patient", "كشف مريض", "حركاته وبنودها والمدفوع والمتبقي"],
    ["booking-movements", "booking", "كشف حركات الحجوزات", "الاستقبال والحجز والإيراد"],
    ["lab-movements", "lab", "كشف حركات المختبر والتحاليل", "الطلبات والبنود والنتائج"],
    ["pharmacy-movements", "pharmacy", "كشف حركات الصيدلية", "الفواتير والأدوية والمبيعات"]];
  const postedCount = entries.filter((e) => e.is_posted).length;
  const balanceDiff = totals.closeD - totals.closeC;
  const num = (v) => <td className="num">{v ? fmtMoney(v) : "—"}</td>;

  let body = null;
  if (tab === "trial") {
    const rows = leafRows.filter((r) => !hideZero || hasAmount(r));
    const diff = totals.closeD - totals.closeC;
    body = (<>
      <div className="page-help">ميزان المراجعة {curCode && `(${curCode})`} — أرصدة افتتاحية
        + حركات القيود {postedOnly ? "المرحّلة" : "كلها"} على حسابات المستوى السادس.
        {Math.abs(diff) < 0.005
          ? " ✅ الميزان متوازن: إجمالي المدين = إجمالي الدائن."
          : ` ⚠️ فرق ${fmtMoney(Math.abs(diff))} — راجع الأرصدة الافتتاحية أو قيودًا غير متوازنة.`}</div>
      <div className="card table-wrap"><table>
        <thead><tr><th>الحساب</th><th>افتتاحي مدين</th><th>افتتاحي دائن</th>
          <th>حركة مدين</th><th>حركة دائن</th><th>ختامي مدين</th><th>ختامي دائن</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.account.id}>
            <td><button className="link-btn" onClick={() => openStatement(r.account.id)}>
              {r.account.code} - {r.account.name}</button></td>
            {num(r.openD)}{num(r.openC)}{num(r.moveD)}{num(r.moveC)}{num(r.closeD)}{num(r.closeC)}</tr>)}
          {!rows.length && <tr><td colSpan={7} className="empty">لا أرصدة أو حركات بهذه الفلاتر</td></tr>}
          <tr className="totals-row"><td>الإجمالي</td>{num(totals.openD)}{num(totals.openC)}
            {num(totals.moveD)}{num(totals.moveC)}{num(totals.closeD)}{num(totals.closeC)}</tr>
        </tbody></table></div></>);
  } else if (tab === "gl") {
    const rows = rollRows.filter((r) => !hideZero || hasAmount(r));
    body = (<>
      <div className="page-help">الأستاذ العام مجمّعًا: كل حساب أب يجمع أبناءه حتى المستوى السادس.
        اضغط أي حساب لفتح كشف حسابه.</div>
      <div className="card table-wrap"><table>
        <thead><tr><th>الحساب</th><th>المستوى</th><th>افتتاحي (صافي)</th>
          <th>حركة مدين</th><th>حركة دائن</th><th>الرصيد الختامي</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.account.id}
            className={Number(r.account.level) === 6 ? "" : "gl-parent"}>
            <td style={{ paddingInlineStart: `${8 + (Number(r.account.level || 1) - 1) * 18}px` }}>
              <button className="link-btn" onClick={() => openStatement(r.account.id)}>
                {r.account.code} - {r.account.name}</button></td>
            <td>{r.account.level}</td>
            <td className="num">{fmtMoney(r.openD - r.openC)}</td>
            {num(r.moveD)}{num(r.moveC)}
            <td className="num"><b>{fmtMoney(Math.abs(r.net))}</b> {r.net >= 0 ? "مدين" : "دائن"}</td>
          </tr>)}
          {!rows.length && <tr><td colSpan={6} className="empty">لا حركات بهذه الفلاتر</td></tr>}
        </tbody></table></div></>);
  } else if (tab === "statement") {
    const sel = accountId || leafRows.find(hasAmount)?.account.id || accounts[0]?.id;
    const ids = calc.descendants(sel);
    const opening = [...ids].reduce((sum, id) => {
      const r = calc.per.get(id); return sum + (r ? r.openD - r.openC : 0); }, 0);
    const rows = lines.filter((l) => ids.has(l.account))
      .sort((a, b) => String(entryById.get(a.entry)?.entry_date || "")
        .localeCompare(String(entryById.get(b.entry)?.entry_date || "")) ||
        a.entry - b.entry || a.id - b.id);
    let running = opening;
    body = (<>
      <div className="report-filters">
        <label className="field"><span>الحساب</span>
          <select value={sel || ""} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>
              {"— ".repeat(Math.max(0, (a.level || 1) - 1))}{a.code} - {a.name}</option>)}
          </select></label>
      </div>
      <div className="page-help">كشف حساب {byId.get(Number(sel))?.code} - {byId.get(Number(sel))?.name}
        {curCode && ` (${curCode})`} — الرصيد الافتتاحي {fmtMoney(Math.abs(opening))}
        {opening >= 0 ? " مدين" : " دائن"}. اضغط رقم القيد لتتبّعه، أو المصدر لفتح مستنده.</div>
      <div className="card table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>القيد</th><th>البيان / المصدر</th>
          <th>مدين</th><th>دائن</th><th>الرصيد الجاري</th></tr></thead>
        <tbody>
          <tr className="gl-parent"><td colSpan={3}>رصيد افتتاحي</td>
            {num(Math.max(0, opening))}{num(Math.max(0, -opening))}
            <td className="num">{fmtMoney(Math.abs(opening))} {opening >= 0 ? "مدين" : "دائن"}</td></tr>
          {rows.map((l) => { const e = entryById.get(l.entry);
            running += Number(l.debit || 0) - Number(l.credit || 0);
            return <tr key={l.id}>
              <td>{e?.entry_date || "—"}</td>
              <td><button className="link-btn" onClick={() => openEntry(l.entry)}>
                {e?.code || `#${l.entry}`}</button></td>
              <td>{cleanDesc(e) || l.note || "—"}
                {sourceEndpointOf(e) && <> — <button className="link-btn"
                  onClick={() => openSource(e)}>↩ {sourceLabel(e)}</button></>}</td>
              {num(Number(l.debit || 0))}{num(Number(l.credit || 0))}
              <td className="num">{fmtMoney(Math.abs(running))} {running >= 0 ? "مدين" : "دائن"}</td>
            </tr>; })}
          {!rows.length && <tr><td colSpan={6} className="empty">
            لا حركات مرحّلة على هذا الحساب بهذه الفلاتر</td></tr>}
        </tbody></table></div></>);
  } else if (tab === "journal") {
    const rows = entries
      .filter((e) => (!from || (e.entry_date || "") >= from) &&
        (!to || (e.entry_date || "") <= to) &&
        (!currency || Number(e.currency) === Number(currency)))
      .sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)) || a.id - b.id);
    body = (<>
      <div className="page-help">تقرير القيود: كل قيد بمجموعه وتوازنه ومصدره وأثره في الأستاذ.
        القيد غير المرحّل لا يؤثر في الأرصدة حتى يُرحّل.</div>
      <div className="card table-wrap"><table>
        <thead><tr><th>القيد</th><th>التاريخ</th><th>البيان</th><th>المصدر</th>
          <th>مدين</th><th>دائن</th><th>الحالة</th><th>الأثر</th></tr></thead>
        <tbody>{rows.map((e) => { const t = entryTotals(e.id);
          const balanced = t.d > 0 && Math.abs(t.d - t.c) < 0.005;
          return <tr key={e.id} className={entryId === e.id ? "row-focus" : ""}>
            <td><button className="link-btn" onClick={() => setEntryId(entryId === e.id ? "" : e.id)}>
              {e.code || `#${e.id}`}</button></td>
            <td>{e.entry_date}</td><td>{cleanDesc(e) || "—"}</td>
            <td>{sourceEndpointOf(e)
              ? <button className="link-btn" onClick={() => openSource(e)}>↩ {sourceLabel(e)}</button>
              : "يدوي"}</td>
            {num(t.d)}{num(t.c)}
            <td><span className={`badge ${e.is_posted ? "on" : "warn"}`}><i/>
              {e.is_posted ? "مرحّل" : "غير مرحّل"}</span>{" "}
              <span className={`badge ${balanced ? "info" : "danger"}`}><i/>
              {balanced ? "متوازن" : "غير متوازن"}</span></td>
            <td>{e.is_posted ? "داخل الأستاذ" : "لا أثر بعد"}</td></tr>; })}
          {!rows.length && <tr><td colSpan={8} className="empty">لا قيود بهذه الفلاتر</td></tr>}
        </tbody></table></div>
      {entryId && entryById.get(entryId) && (
        <div className="card balance-summary">
          <h2>سطور القيد {entryById.get(entryId).code} — أثره في الأستاذ العام</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>الحساب</th><th>مدين</th><th>دائن</th><th>ملاحظة</th></tr></thead>
            <tbody>{entryLines(entryId).map((l) => <tr key={l.id}>
              <td><button className="link-btn" onClick={() => openStatement(l.account)}>
                {byId.get(l.account)?.code} - {byId.get(l.account)?.name}</button></td>
              {num(Number(l.debit || 0))}{num(Number(l.credit || 0))}<td>{l.note || "—"}</td></tr>)}
              {!entryLines(entryId).length &&
                <tr><td colSpan={4} className="empty">القيد بلا سطور بعد</td></tr>}
            </tbody></table></div>
          {sourceEndpointOf(entryById.get(entryId)) &&
            <button className="primary" onClick={() => openSource(entryById.get(entryId))}>
              ↩ فتح المستند المصدر</button>}
        </div>)}
    </>);
  } else if (tab === "trace") {
    const docs = (data[sourceEp] || []).filter((r) =>
      !sourceSearch || norm(JSON.stringify(r)).includes(norm(sourceSearch)));
    const doc = docs.find((r) => r.id === Number(sourceId)) || docs[0];
    const linked = doc ? entries.filter((e) => {
      const src = sourceEndpointOf(e);
      return src && src.endpoint === sourceEp && src.id === doc.id; }) : [];
    const effect = new Map();
    for (const e of linked) for (const l of entryLines(e.id)) {
      const r = effect.get(l.account) || { d: 0, c: 0, postedD: 0, postedC: 0 };
      r.d += Number(l.debit || 0); r.c += Number(l.credit || 0);
      if (e.is_posted) { r.postedD += Number(l.debit || 0); r.postedC += Number(l.credit || 0); }
      effect.set(l.account, r);
    }
    const typeName = Object.keys(SOURCE_TYPES).find((k) => SOURCE_TYPES[k] === sourceEp);
    body = (<>
      <div className="report-filters">
        <label className="field"><span>نوع المستند</span>
          <select value={sourceEp} onChange={(e) => { setSourceEp(e.target.value); setSourceId(""); }}>
            {SOURCE_ENDPOINTS.map((ep) => <option key={ep} value={ep}>{ENTITIES[ep]?.title || ep}</option>)}
          </select></label>
        <label className="field"><span>بحث</span>
          <input value={sourceSearch} onChange={(e) => setSourceSearch(e.target.value)}
                 placeholder="رمز أو اسم…" /></label>
        <label className="field"><span>المستند</span>
          <select value={doc?.id || ""} onChange={(e) => setSourceId(e.target.value)}>
            {docs.map((r) => <option key={r.id} value={r.id}>{labelOf(r)}</option>)}
          </select></label>
      </div>
      {!doc && <div className="page-help">لا مستندات من هذا النوع بعد.</div>}
      {doc && (<>
        <div className="page-help">تتبع {ENTITIES[sourceEp]?.title}: <b>{labelOf(doc)}</b> —
          {linked.length
            ? ` مرتبط بـ ${linked.length} قيد. الأثر المرحّل داخل الأستاذ، وغير المرحّل لا أثر له بعد.`
            : " لا قيد مرتبط به بعد، فأثره في الأستاذ العام صفر حتى يُنشأ قيد ويُرحّل."}</div>
        <div className="page-actions">
          <button className="primary" onClick={() => goEntity(sourceEp, doc.code || String(doc.id))}>
            فتح المستند</button>
          <button className="primary" onClick={() => go("journal-entries", {
            entry_date: new Date().toISOString().slice(0, 10),
            description: `قيد ${ENTITIES[sourceEp]?.title || ""} ${labelOf(doc)}`,
            source_type: typeName || "يدوي", source_id: doc.id,
            currency: currency ? Number(currency) : "" })}>
            ＋ إنشاء قيد مرتبط بهذا المستند</button>
        </div>
        {!!linked.length && <div className="card table-wrap"><table>
          <thead><tr><th>القيد</th><th>التاريخ</th><th>البيان</th><th>مدين</th>
            <th>دائن</th><th>الحالة</th></tr></thead>
          <tbody>{linked.map((e) => { const t = entryTotals(e.id); return <tr key={e.id}>
            <td><button className="link-btn" onClick={() => openEntry(e.id)}>{e.code}</button></td>
            <td>{e.entry_date}</td><td>{cleanDesc(e) || "—"}</td>{num(t.d)}{num(t.c)}
            <td><span className={`badge ${e.is_posted ? "on" : "warn"}`}><i/>
              {e.is_posted ? "مرحّل — داخل الأستاذ" : "غير مرحّل — لا أثر بعد"}</span></td>
          </tr>; })}</tbody></table></div>}
        {!!effect.size && <div className="card balance-summary">
          <h2>الأثر في الأستاذ العام</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>الحساب</th><th>مدين مرحّل</th><th>دائن مرحّل</th>
              <th>صافي الأثر</th></tr></thead>
            <tbody>{[...effect.entries()].map(([accId, r]) => <tr key={accId}>
              <td><button className="link-btn" onClick={() => openStatement(accId)}>
                {byId.get(accId)?.code} - {byId.get(accId)?.name}</button></td>
              {num(r.postedD)}{num(r.postedC)}
              <td className="num">{fmtMoney(Math.abs(r.postedD - r.postedC))}
                {r.postedD >= r.postedC ? " مدين" : " دائن"}</td></tr>)}
            </tbody></table></div></div>}
      </>)}
    </>);
  }


  // ---- Balance sheet + department movement statements ----
  const nameOf = (ep, id) => {
    const r = (data[ep] || []).find((x) => x.id === Number(id));
    return r ? (r.name_ar || r.name || r.code || `#${r.id}`) : "—";
  };
  const inPeriod = (d) => { const day = String(d || "").slice(0, 10); return (!from && !to) || (day && (!from || day >= from) && (!to || day <= to)); };
  const linkedEntries = (ep, id) => entries.filter((e) => {
    const src = sourceEndpointOf(e);
    return src && src.endpoint === ep && src.id === Number(id); });
  const journalCell = (ep, id) => {
    const linked = linkedEntries(ep, id);
    if (!linked.length) return <span className="badge warn"><i/>بلا قيد</span>;
    return <>{linked.map((e) => <button key={e.id} className="link-btn"
      onClick={() => openEntry(e.id)}>{e.code || `#${e.id}`}{e.is_posted ? "" : " (غير مرحّل)"}</button>)}</>;
  };
  const docBtn = (ep, r) => <button className="link-btn"
    onClick={() => goEntity(ep, r.code || String(r.id))}>{r.code || `#${r.id}`}</button>;

  if (tab === "balance-sheet") {
    const rootOf = (r) => String(r.account.code || "").charAt(0);
    const section = (root, sign) => leafRows
      .filter((r) => rootOf(r) === root && (!hideZero || hasAmount(r)))
      .map((r) => ({ ...r, amount: sign * r.net }));
    const assets = section("1", 1), liabilities = section("2", -1);
    const expenses = section("3", 1), revenues = section("4", -1);
    const sum = (rows) => rows.reduce((t, r) => t + r.amount, 0);
    const totalAssetsLeaf = sum(assets), totalLiabilities = sum(liabilities);
    const totalExpenses = sum(expenses), totalRevenues = sum(revenues);
    const result = totalRevenues - totalExpenses;
    // Opening balances sitting on non-leaf accounts (should move to level 6)
    const nonLeaf = (data["account-balances"] || []).filter((b) => {
      const a = byId.get(b.account);
      return a && Number(a.level) !== 6 &&
        (!currency || Number(b.currency) === Number(currency)) &&
        (!fiscalYear || Number(b.fiscal_year) === Number(fiscalYear));
    });
    const nonLeafNet = nonLeaf.reduce((t, b) =>
      t + Number(b.debit || 0) - Number(b.credit || 0), 0);
    const totalAssets = totalAssetsLeaf + nonLeafNet;
    const totalSide = totalLiabilities + result;
    const diff = totalAssets - totalSide;
    const sideTable = (title, rows, total, extra) => (
      <div className="card table-wrap"><table>
        <thead><tr><th>{title}</th><th>المبلغ {curCode && `(${curCode})`}</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.account.id}>
            <td><button className="link-btn" onClick={() => openStatement(r.account.id)}>
              {r.account.code} - {r.account.name}</button></td>
            <td className="num">{fmtMoney(r.amount)}</td></tr>)}
          {!rows.length && <tr><td colSpan={2} className="empty">لا أرصدة بهذه الفلاتر</td></tr>}
          {extra}
          <tr className="totals-row"><td>الإجمالي</td>
            <td className="num">{fmtMoney(total)}</td></tr>
        </tbody></table></div>);
    body = (<>
      <div className="page-help">الميزانية العمومية (قائمة المركز المالي) {curCode && `(${curCode})`} —
        الأصول مقابل الخصوم وحقوق الملكية + نتيجة النشاط (الإيرادات − المصروفات)،
        من الأرصدة الافتتاحية وحركات القيود {postedOnly ? "المرحّلة" : "كلها"} على حسابات المستوى السادس.
        {Math.abs(diff) < 0.005
          ? " ✅ الميزانية متوازنة: الأصول = الخصوم + نتيجة النشاط."
          : ` ⚠️ فرق ${fmtMoney(Math.abs(diff))}${nonLeaf.length
              ? ` — منه رصيد ${fmtMoney(Math.abs(nonLeafNet))} على حساب غير أخير (ليس مستوى سادس) يحتاج نقله لحساب مستوى سادس أو حذفه بقرارك.`
              : " — راجع الأرصدة الافتتاحية أو قيودًا غير متوازنة."}`}</div>
      <div className="balance-sheet-grid">
        {sideTable("الأصول", assets, totalAssets, nonLeaf.length ? (
          <tr className="gl-parent"><td>أرصدة على حسابات غير أخيرة — تحتاج نقلًا للمستوى السادس</td>
            <td className="num">{fmtMoney(nonLeafNet)}</td></tr>) : null)}
        {sideTable("الخصوم وحقوق الملكية", liabilities, totalSide, (
          <tr className="gl-parent"><td>نتيجة النشاط (إيرادات {fmtMoney(totalRevenues)} − مصروفات {fmtMoney(totalExpenses)})</td>
            <td className="num">{fmtMoney(result)}</td></tr>))}
      </div>
      <div className="card balance-summary">
        <h2>نتيجة النشاط بالتفصيل</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>الحساب</th><th>النوع</th><th>المبلغ {curCode && `(${curCode})`}</th></tr></thead>
          <tbody>
            {revenues.map((r) => <tr key={r.account.id}>
              <td><button className="link-btn" onClick={() => openStatement(r.account.id)}>
                {r.account.code} - {r.account.name}</button></td>
              <td>إيراد</td><td className="num">{fmtMoney(r.amount)}</td></tr>)}
            {expenses.map((r) => <tr key={r.account.id}>
              <td><button className="link-btn" onClick={() => openStatement(r.account.id)}>
                {r.account.code} - {r.account.name}</button></td>
              <td>مصروف</td><td className="num">{fmtMoney(r.amount)}</td></tr>)}
            {!revenues.length && !expenses.length &&
              <tr><td colSpan={3} className="empty">لا إيرادات أو مصروفات مرحّلة بعد</td></tr>}
            <tr className="totals-row"><td>نتيجة النشاط</td><td>{result >= 0 ? "ربح" : "خسارة"}</td>
              <td className="num">{fmtMoney(result)}</td></tr>
          </tbody></table></div>
      </div>
    </>);

  }

  // ---- Patient statement: every movement of one patient (booking / lab /
  // pharmacy / radiology) with its items, amounts, paid and remaining.
  // Paid is explicit for radiology (paid_amount); for the other movements
  // there is no paid field, so cash/wallet counts as fully paid and
  // credit/insurance as unpaid — stated on screen, never hidden.
  const openPatientStatement = (pid, kind = "all") => {
    setPatientId(String(pid || "")); setPatientKind(kind); setTab("patient-statement");
  };
  const paidOf = (r, net) => {
    if (Number(r.paid_amount || 0) > 0)
      return Math.min(net, Number(r.paid_amount));
    return ["نقدًا", "محفظة"].includes(r.payment_type) ? net : 0;
  };
  const personOf = (kind, r) => {
    if (kind === "purchase") return { personKey: r.supplier ? `supplier:${r.supplier}` : "supplier:none",
      personLabel: r.supplier ? `المورد: ${nameOf("suppliers", r.supplier)}` : "مورد غير محدد" };
    if (r.patient) return { personKey: `patient:${r.patient}`,
      personLabel: nameOf("patients", r.patient) };
    return { personKey: "walkin",
      personLabel: kind === "pharmacy" ? "مشتري صيدلية (زائر)" : "بدون مريض محدد" };
  };
  const patientMovements = (pid) => {
    const mine = (rows, dateKey) => (rows || [])
      .filter((r) => r.is_active !== false &&
        !["ملغي", "أُلغي", "ملغاة", "مرتجعة"].includes(r.status) &&
        (!pid || Number(r.patient) === Number(pid)) && inPeriod(r[dateKey]));
    const out = [];
    for (const r of mine(data.bookings, "booking_date")) {
      const total = Number(r.amount || 0), discount = Number(r.discount || 0);
      const net = Math.max(0, total - discount);
      const paid = paidOf(r, net);
      out.push({ key: `bookings-${r.id}`, kind: "booking", ep: "bookings", row: r,
        title: "حجز واستقبال", date: r.booking_date, code: r.code,
        meta: [nameOf("clinics", r.clinic), nameOf("doctors", r.doctor),
               r.booking_time ? String(r.booking_time).slice(0, 5) : "", r.status]
              .filter((x) => x && x !== "—").join(" • "),
        items: (() => { const its = (data["booking-items"] || [])
            .filter((i) => i.booking === r.id);
          const marked = its.length ? null : decodeLinesMarker(r.initial_diagnosis);
          if (its.length) return its.map((i) => ({ name: nameOf("clinics", i.clinic),
            qty: Number(i.quantity || 0), price: Number(i.price || 0),
            amount: Number(i.quantity || 0) * Number(i.price || 0) }));
          if (marked?.length) return marked.map((i) => ({ name: nameOf("clinics", i.item),
            qty: Number(i.quantity || 0), price: Number(i.price || 0),
            amount: Number(i.quantity || 0) * Number(i.price || 0) }));
          return [{ name: `خدمة ${nameOf("clinics", r.clinic)}`, qty: 1, price: total, amount: total }]; })(),
        total, discount, net, paid, remaining: Math.max(0, net - paid),
        insuranceRate: Number(r.insurance_pay_rate || 0), paymentType: r.payment_type, insuranceCard: r.insurance_card_number || "",
        ...personOf("booking", r) });
    }
    for (const r of mine(data["lab-requests"], "request_date")) {
      const its = (data["lab-request-items"] || []).filter((i) => i.request === r.id);
      const res = (data["lab-results"] || []).filter((x) => x.request === r.id);
      const labQty = (i) => Number(i.quantity ??
          (String(i.barcode || "").match(/#q([0-9.]+)$/)?.[1] || 1));
      const labPrice = (i) => i.quantity == null && /#q/.test(String(i.barcode || ""))
          ? Number(i.price || 0) / (labQty(i) || 1) : Number(i.price || 0);
      const total = Number(r.total_amount ||
        its.reduce((t, i) => t + labQty(i) * labPrice(i), 0));
      const discount = Number(r.discount || 0);
      const net = Math.max(0, total - discount);
      const paid = paidOf(r, net);
      out.push({ key: `lab-requests-${r.id}`, kind: "lab", ep: "lab-requests", row: r,
        title: "مختبر وتحاليل", date: r.request_date, code: r.code,
        meta: [nameOf("doctors", r.doctor)].filter((x) => x !== "—").join(" • "),
        items: its.length ? its.map((i) => ({ name: nameOf("lab-tests", i.test),
          qty: labQty(i), price: labPrice(i), amount: labQty(i) * labPrice(i),
          note: res.find((x) => x.test === i.test)?.result || "" }))
          : [{ name: "طلب تحليل (بلا بنود مدخلة)", qty: 1, price: total, amount: total }],
        total, discount, net, paid, remaining: Math.max(0, net - paid),
        insuranceRate: Number(r.insurance_pay_rate || 0), paymentType: r.payment_type, insuranceCard: r.insurance_card_number || "",
        ...personOf("lab", r) });
    }
    for (const r of mine(data["pharmacy-invoices"], "invoice_date")) {
      const its = (data["pharmacy-invoice-items"] || []).filter((i) => i.invoice === r.id);
      const total = Number(r.total_amount ||
        its.reduce((t, i) => t + Number(i.quantity || 0) * Number(i.sale_price || 0), 0));
      const discount = Number(r.discount || 0);
      const net = Math.max(0, total - discount);
      const paid = paidOf(r, net);
      out.push({ key: `pharmacy-invoices-${r.id}`, kind: "pharmacy", ep: "pharmacy-invoices", row: r,
        title: "صيدلية", date: r.invoice_date, code: r.code,
        meta: [nameOf("doctors", r.doctor)].filter((x) => x !== "—").join(" • "),
        items: its.length ? its.map((i) => ({ name: `${nameOf("medicines", i.medicine)} (${i.unit || "باكت"})`,
          qty: Number(i.quantity || 0), price: Number(i.sale_price || 0),
          amount: Number(i.quantity || 0) * Number(i.sale_price || 0) }))
          : [{ name: "فاتورة صيدلية (بلا بنود مدخلة)", qty: 1, price: total, amount: total }],
        total, discount, net, paid, remaining: Math.max(0, net - paid),
        insuranceRate: Number(r.insurance_pay_rate || 0), paymentType: r.payment_type, insuranceCard: r.insurance_card_number || "",
        ...personOf("pharmacy", r) });
    }
    for (const r of mine(data["radiology-requests"], "request_date")) {
      const res = (data["radiology-results"] || []).filter((x) => x.request === r.id);
      const total = Number(r.price || 0);
      const marked = decodeLinesMarker(r.notes);
      const discount = Number(r.discount ?? 0);
      const net = Math.max(0, total - discount);
      const paid = paidOf(r, net);
      out.push({ key: `radiology-requests-${r.id}`, kind: "radiology", ep: "radiology-requests", row: r,
        title: "أشعة", date: r.request_date, code: r.code,
        meta: [nameOf("doctors", r.doctor), r.status].filter((x) => x && x !== "—").join(" • "),
        items: (() => { const its = (data["radiology-request-items"] || [])
            .filter((i) => i.request === r.id);
          const note = res.map((x) => x.result).filter(Boolean).join("، ");
          if (its.length) return its.map((i, ix) => ({
            name: nameOf("radiology-services", i.service),
            qty: Number(i.quantity || 0), price: Number(i.price || 0),
            amount: Number(i.quantity || 0) * Number(i.price || 0),
            note: ix === 0 ? note : "" }));
          if (marked?.length) return marked.map((i, ix) => ({
            name: nameOf("radiology-services", i.item),
            qty: Number(i.quantity || 0), price: Number(i.price || 0),
            amount: Number(i.quantity || 0) * Number(i.price || 0),
            note: ix === 0 ? note : "" }));
          return [{ name: nameOf("radiology-services", r.service), qty: 1,
            price: total, amount: total, note }]; })(),
        total, discount, net, paid, remaining: Math.max(0,
          (net - paid)),
        insuranceRate: Number(r.insurance_pay_rate || 0), paymentType: r.payment_type, insuranceCard: r.insurance_card_number || "", ...personOf("radiology", r) });
    }
    if (!pid) for (const r of (data["purchase-invoices"] || [])
        .filter((x) => x.is_active !== false && inPeriod(x.invoice_date))) {
      const its = (data["purchase-invoice-items"] || []).filter((i) => i.invoice === r.id);
      const total = Number(r.total_amount ||
        its.reduce((t, i) => t + Number(i.quantity || 0) * Number(i.purchase_price || 0), 0));
      const discount = Number(r.discount || 0), tax = Number(r.tax || 0);
      const net = Math.max(0, total - discount + tax);
      const paid = paidOf(r, net);
      out.push({ key: `purchase-invoices-${r.id}`, kind: "purchase", ep: "purchase-invoices", row: r,
        title: "فاتورة شراء (مشتريات)", date: r.invoice_date, code: r.invoice_no || r.code,
        meta: [r.notes].filter(Boolean).join(" • "),
        items: its.length ? its.map((i) => ({ name: nameOf("items", i.item),
          qty: Number(i.quantity || 0), price: Number(i.purchase_price || 0),
          amount: Number(i.quantity || 0) * Number(i.purchase_price || 0) }))
          : [{ name: "فاتورة شراء (بلا بنود مدخلة)", qty: 1, price: total, amount: total }],
        total, discount, tax, net, paid, remaining: Math.max(0, net - paid),
        insuranceRate: 0, paymentType: r.payment_type, ...personOf("purchase", r) });
    }
    return out.sort((a, b) => (pid ? 1 : -1) *
      String(a.date).localeCompare(String(b.date)) || a.key.localeCompare(b.key));
  };
  const printOneMovement = (key) => {
    setPrintMovement(key);
    const clear = () => { setPrintMovement("");
      window.removeEventListener("afterprint", clear); };
    window.addEventListener("afterprint", clear);
    setTimeout(() => { window.print(); setTimeout(clear, 60000); }, 60);
  };

  // One printable invoice/statement card for any operation.
  const movementCard = (m, showPerson = false) => (
    <article key={m.key}
      className={`card movement-card ${printMovement === m.key ? "print-this" : ""}`}>
      <div className="movement-head">
        <div><b>فاتورة {m.title} — {m.code || `#${m.row.id}`}</b>
          <small>{m.personLabel ? `${m.personLabel} • ` : ""}{m.date}
            {m.meta ? ` • ${m.meta}` : ""}
            {m.paymentType ? ` • الدفع: ${m.paymentType}` : ""}
            {m.insuranceRate ? ` • تأمين ${m.insuranceRate}%` : ""}{m.insuranceCard ? ` • بطاقة ${m.insuranceCard}` : ""}
            {m.remaining > 0 ? " • عليها متبقي" : " • مدفوعة بالكامل"}</small></div>
        <div className="movement-head-actions no-print">
          {docBtn(m.ep, m.row)}
          <button type="button" className="link-btn"
            onClick={() => printOneMovement(m.key)}>طباعة الفاتورة / PDF</button>
          {journalCell(m.ep, m.row.id)}
        </div>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>البند</th><th>الكمية</th><th>السعر</th><th>المبلغ</th></tr></thead>
        <tbody>
          {m.items.map((i, ix) => <tr key={ix}>
            <td>{i.name}{i.note ? <small className="movement-note">{i.note}</small> : null}</td>
            <td>{i.qty}</td><td className="num">{fmtMoney(i.price)}</td>
            <td className="num">{fmtMoney(i.amount)}</td></tr>)}
          <tr className="totals-row"><td>الإجمالي</td><td></td><td></td>
            <td className="num">{fmtMoney(m.total)}</td></tr>
          {m.discount > 0 && <tr><td>الخصم</td><td></td><td></td>
            <td className="num">-{fmtMoney(m.discount)}</td></tr>}
          {m.tax > 0 && <tr><td>الضريبة</td><td></td><td></td>
            <td className="num">+{fmtMoney(m.tax)}</td></tr>}
          <tr className="totals-row"><td>الصافي</td><td></td><td></td>
            <td className="num">{fmtMoney(m.net)}</td></tr>
          {m.insuranceRate > 0 && <>
            <tr><td>على التأمين ({m.insuranceRate}%)</td><td></td><td></td>
              <td className="num">{fmtMoney(Math.round(m.net * m.insuranceRate) / 100)}</td></tr>
            <tr><td>على المريض</td><td></td><td></td>
              <td className="num">{fmtMoney(m.net - Math.round(m.net * m.insuranceRate) / 100)}</td></tr></>}
          <tr><td>المدفوع</td><td></td><td></td>
            <td className="num">{fmtMoney(m.paid)}</td></tr>
          <tr className={m.remaining > 0 ? "gl-parent" : ""}><td>المتبقي</td><td></td><td></td>
            <td className="num"><b>{fmtMoney(m.remaining)}</b></td></tr>
        </tbody></table></div>
    </article>);

  if (tab === "invoices") {
    const depts = [["all", "كل الأقسام"], ["booking", "الاستقبال والحجز"],
      ["lab", "المختبر والتحاليل"], ["pharmacy", "الصيدلية"],
      ["radiology", "الأشعة"], ["purchase", "المشتريات"]];
    const all = patientMovements(null);
    const q = invSearch.trim().toLowerCase();
    const rows = all.filter((m) =>
      (invDept === "all" || m.kind === invDept) &&
      (!invPerson || m.personKey === invPerson) &&
      (invStatus === "all" || (invStatus === "paid" ? m.remaining <= 0 : m.remaining > 0)) &&
      (!q || `${m.code || ""} ${m.title} ${m.personLabel || ""} ${m.meta || ""} ${m.items.map((i) => i.name).join(" ")}`
        .toLowerCase().includes(q)));
    const tot = rows.reduce((t, m) => ({ total: t.total + m.total,
      discount: t.discount + m.discount, net: t.net + m.net,
      paid: t.paid + m.paid, remaining: t.remaining + m.remaining }),
      { total: 0, discount: 0, net: 0, paid: 0, remaining: 0 });
    const deptStat = (id) => {
      const r = id === "all" ? all : all.filter((m) => m.kind === id);
      return { count: r.length, net: r.reduce((t, m) => t + m.net, 0),
               remaining: r.reduce((t, m) => t + m.remaining, 0) };
    };
    const persons = [...new Map(all.map((m) => [m.personKey, m.personLabel])).entries()]
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "ar"));
    body = (<div className={`patient-stmt ${printMovement ? "single" : ""}`}>
      <div className="invoice-depts no-print" role="tablist" aria-label="القسم">
        {depts.map(([id, label]) => { const st = deptStat(id); return (
          <button key={id} type="button" role="tab" aria-selected={invDept === id}
            className={`card invoice-dept ${invDept === id ? "active" : ""}`}
            onClick={() => setInvDept(id)}>
            <b>{label}</b><span>{st.count} فاتورة</span>
            <strong>{fmtMoney(st.net)}</strong>
            <small>{st.remaining > 0 ? `متبقي ${fmtMoney(st.remaining)}` : "لا متبقي"}</small>
          </button>); })}
      </div>
      <div className="card patient-picker no-print">
        <label className="field"><span>بحث (رقم فاتورة / اسم / بند)</span>
          <input value={invSearch} onChange={(e) => setInvSearch(e.target.value)}
            placeholder="ابحث في كل الفواتير…" /></label>
        <label className="field"><span>الفرد (مريض / مشتري / مورد)</span>
          <select value={invPerson} onChange={(e) => setInvPerson(e.target.value)}>
            <option value="">كل الأفراد — القسم كامل</option>
            {persons.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select></label>
        <label className="field"><span>حالة الدفع</span>
          <select value={invStatus} onChange={(e) => setInvStatus(e.target.value)}>
            <option value="all">الكل</option>
            <option value="paid">مدفوعة بالكامل</option>
            <option value="due">عليها متبقي</option>
          </select></label>
      </div>
      <div className="page-help">فواتير العمليات: {rows.length} فاتورة
        {invDept !== "all" ? ` في ${depts.find((d) => d[0] === invDept)?.[1]}` : " في كل الأقسام"}
        {invPerson ? ` — ${persons.find(([k]) => k === invPerson)?.[1] || ""}` : " — للقسم كامل"}،
        بالفترة المختارة من الفلاتر أعلاه: الصافي {fmtMoney(tot.net)}،
        المدفوع {fmtMoney(tot.paid)}، المتبقي {fmtMoney(tot.remaining)}.
        كل عملية لها فاتورة: حجز، تحليل، صيدلية (مريض أو مشتري زائر)، أشعة، وشراء من مورد.
        اطبع فاتورة واحدة من زرها، أو كل المعروض من زر الطباعة/PDF أعلى الصفحة.
        المدفوع صريح في الأشعة، وفي بقية العمليات النقدي/المحفظة مدفوع كامل والآجل/التأمين متبقٍ.</div>
      <div className="patient-totals">
        {[["عدد الفواتير", rows.length], ["الإجمالي", tot.total], ["الخصم", tot.discount],
          ["الصافي", tot.net], ["المدفوع", tot.paid], ["المتبقي", tot.remaining]]
          .map(([label, v]) => (
          <div key={label} className={`card patient-total ${label === "المتبقي" && v > 0 ? "due" : ""}`}>
            <span>{label}</span><strong>{label === "عدد الفواتير" ? v : fmtMoney(v)}</strong></div>))}
      </div>
      <div className="card table-wrap invoice-list no-print"><table>
        <thead><tr><th>الفاتورة</th><th>القسم</th><th>الفرد</th><th>التاريخ</th>
          <th>الصافي</th><th>المدفوع</th><th>المتبقي</th><th>الحالة</th><th>إجراء</th></tr></thead>
        <tbody>{rows.map((m) => <tr key={m.key}>
          <td>{docBtn(m.ep, m.row)}</td><td>{m.title}</td><td>{m.personLabel}</td>
          <td>{m.date}</td><td className="num"><b>{fmtMoney(m.net)}</b></td>
          <td className="num">{fmtMoney(m.paid)}</td>
          <td className="num">{fmtMoney(m.remaining)}</td>
          <td><span className={`badge ${m.remaining > 0 ? "warn" : "on"}`}><i/>
            {m.remaining > 0 ? "عليها متبقي" : "مدفوعة"}</span></td>
          <td><button type="button" className="link-btn no-print"
            onClick={() => printOneMovement(m.key)}>طباعة / PDF</button></td></tr>)}
          {!rows.length && <tr><td colSpan={9} className="empty">
            لا فواتير بهذه الفلاتر — غيّر القسم أو الفرد أو الفترة.</td></tr>}
          <tr className="totals-row"><td>الإجمالي ({rows.length})</td><td colSpan={3}></td>
            <td className="num">{fmtMoney(tot.net)}</td>
            <td className="num">{fmtMoney(tot.paid)}</td>
            <td className="num">{fmtMoney(tot.remaining)}</td><td colSpan={2}></td></tr>
        </tbody></table></div>
      {rows.map((m) => movementCard(m, true))}
    </div>);
  } else if (tab === "patient-statement") {
    const patients = data.patients || [];
    const pid = patientId || (patients[0] ? String(patients[0].id) : "");
    const patient = patients.find((x) => x.id === Number(pid));
    const all = pid ? patientMovements(pid) : [];
    const rows = patientKind === "all" ? all : all.filter((m) => m.kind === patientKind);
    const tot = rows.reduce((t, m) => ({ total: t.total + m.total,
      discount: t.discount + m.discount, net: t.net + m.net,
      paid: t.paid + m.paid, remaining: t.remaining + m.remaining }),
      { total: 0, discount: 0, net: 0, paid: 0, remaining: 0 });
    const kinds = [["all", "كل الحركات"], ["booking", "حجوزات"], ["lab", "مختبر وتحاليل"],
                   ["pharmacy", "صيدلية"], ["radiology", "أشعة"]];
    body = (<div className={`patient-stmt ${printMovement ? "single" : ""}`}>
      <div className="card patient-picker no-print">
        <label className="field"><span>المريض</span>
          <select value={pid} onChange={(e) => setPatientId(e.target.value)}>
            {!patients.length && <option value="">لا مرضى بعد</option>}
            {patients.map((x) => <option key={x.id} value={x.id}>
              {x.code ? `${x.code} - ` : ""}{x.name_ar || x.name || `#${x.id}`}</option>)}
          </select></label>
        <div className="patient-kinds" role="tablist" aria-label="نوع الحركة">
          {kinds.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={patientKind === id}
              className={patientKind === id ? "active" : ""}
              onClick={() => setPatientKind(id)}>{label}</button>))}
        </div>
      </div>
      <div className="page-help">كشف مريض{patient ? `: ${patient.code || ""} ${patient.name_ar || ""}` : ""} —
        {rows.length} حركة (حجز/مختبر/صيدلية/أشعة) بالفترة المختارة: الإجمالي {fmtMoney(tot.total)}،
        الخصم {fmtMoney(tot.discount)}، الصافي {fmtMoney(tot.net)}،
        المدفوع {fmtMoney(tot.paid)}، المتبقي {fmtMoney(tot.remaining)}.
        المدفوع صريح في الأشعة، وفي بقية الحركات النقدي/المحفظة يُحسب مدفوعًا كاملًا
        والآجل/التأمين متبقيًا لأنه لا حقل مدفوع فيها.
        اطبع الكشف كاملًا من زر الطباعة/PDF أعلى الصفحة، أو حركة واحدة من زرها.</div>
      <div className="patient-totals">
        {[["الإجمالي", tot.total], ["الخصم", tot.discount], ["الصافي", tot.net],
          ["المدفوع", tot.paid], ["المتبقي", tot.remaining]].map(([label, v]) => (
          <div key={label} className={`card patient-total ${label === "المتبقي" && v > 0 ? "due" : ""}`}>
            <span>{label}</span><strong>{fmtMoney(v)}</strong></div>))}
      </div>
      {rows.map((m) => (
        <article key={m.key}
          className={`card movement-card ${printMovement === m.key ? "print-this" : ""}`}>
          <div className="movement-head">
            <div><b>{m.title} — {m.code || `#${m.row.id}`}</b>
              <small>{m.date}{m.meta ? ` • ${m.meta}` : ""}
                {m.paymentType ? ` • الدفع: ${m.paymentType}` : ""}
                {m.insuranceRate ? ` • تأمين ${m.insuranceRate}%` : ""}{m.insuranceCard ? ` • بطاقة ${m.insuranceCard}` : ""}</small></div>
            <div className="movement-head-actions no-print">
              {docBtn(m.ep, m.row)}
              <button type="button" className="link-btn"
                onClick={() => printOneMovement(m.key)}>طباعة الحركة / PDF</button>
              {journalCell(m.ep, m.row.id)}
            </div>
          </div>
          <div className="table-wrap"><table>
            <thead><tr><th>البند</th><th>الكمية</th><th>السعر</th><th>المبلغ</th></tr></thead>
            <tbody>
              {m.items.map((i, ix) => <tr key={ix}>
                <td>{i.name}{i.note ? <small className="movement-note">{i.note}</small> : null}</td>
                <td>{i.qty}</td><td className="num">{fmtMoney(i.price)}</td>
                <td className="num">{fmtMoney(i.amount)}</td></tr>)}
              <tr className="totals-row"><td>الإجمالي</td><td></td><td></td>
                <td className="num">{fmtMoney(m.total)}</td></tr>
              {m.discount > 0 && <tr><td>الخصم</td><td></td><td></td>
                <td className="num">-{fmtMoney(m.discount)}</td></tr>}
              <tr className="totals-row"><td>الصافي</td><td></td><td></td>
                <td className="num">{fmtMoney(m.net)}</td></tr>
              {m.insuranceRate > 0 && <>
                <tr><td>على التأمين ({m.insuranceRate}%)</td><td></td><td></td>
                  <td className="num">{fmtMoney(Math.round(m.net * m.insuranceRate) / 100)}</td></tr>
                <tr><td>على المريض</td><td></td><td></td>
                  <td className="num">{fmtMoney(m.net - Math.round(m.net * m.insuranceRate) / 100)}</td></tr></>}
              <tr><td>المدفوع</td><td></td><td></td>
                <td className="num">{fmtMoney(m.paid)}</td></tr>
              <tr className={m.remaining > 0 ? "gl-parent" : ""}><td>المتبقي</td><td></td><td></td>
                <td className="num"><b>{fmtMoney(m.remaining)}</b></td></tr>
            </tbody></table></div>
        </article>))}
      {!rows.length && <div className="card empty">
        لا حركات لهذا المريض بهذا النوع والفترة — غيّر المريض أو النوع أو التاريخ.</div>}
    </div>);
  } else if (tab === "booking-movements") {

    const rows = (data.bookings || []).filter((r) => r.is_active !== false && !["ملغي", "أُلغي", "ملغاة", "مرتجعة"].includes(r.status) && inPeriod(r.booking_date))
      .sort((a, b) => String(a.booking_date).localeCompare(String(b.booking_date)) || a.id - b.id);
    const tot = rows.reduce((t, r) => ({ amount: t.amount + Number(r.amount || 0),
      discount: t.discount + Number(r.discount || 0),
      net: t.net + Number(r.net_amount || 0) }), { amount: 0, discount: 0, net: 0 });
    body = (<>
      <div className="page-help">كشف حركات الحجوزات والاستقبال: {rows.length} حركة —
        الإجمالي {fmtMoney(tot.amount)}، الخصم {fmtMoney(tot.discount)}،
        الصافي {fmtMoney(tot.net)}. اضغط رقم الحجز لفتحه، أو رقم القيد لتتبع أثره في الأستاذ.
        مبالغ الحركات كما أُدخلت، وفلتر العملة يخص التقارير المحاسبية.</div>
      <div className="card table-wrap"><table>
        <thead><tr><th>الحجز</th><th>التاريخ والوقت</th><th>المريض</th><th>العيادة</th>
          <th>الطبيب</th><th>الحالة</th><th>الدفع</th><th>المبلغ</th><th>الخصم</th>
          <th>الصافي</th><th>القيد</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}>
          <td>{docBtn("bookings", r)}</td>
          <td>{r.booking_date}{r.booking_time ? ` ${String(r.booking_time).slice(0, 5)}` : ""}</td>
          <td>{nameOf("patients", r.patient)} <button className="link-btn no-print" onClick={() => openPatientStatement(r.patient, "booking")}>كشف المريض</button></td><td>{nameOf("clinics", r.clinic)}</td>
          <td>{nameOf("doctors", r.doctor)}</td><td>{r.status || "—"}</td>
          <td>{r.payment_type || "—"}{r.payment_method ? ` — ${nameOf("payment-methods", r.payment_method)}` : ""}</td>
          {num(Number(r.amount || 0))}{num(Number(r.discount || 0))}
          <td className="num"><b>{fmtMoney(r.net_amount)}</b></td>
          <td>{journalCell("bookings", r.id)}</td></tr>)}
          {!rows.length && <tr><td colSpan={11} className="empty">لا حركات حجوزات بهذه الفترة</td></tr>}
          <tr className="totals-row"><td>الإجمالي ({rows.length})</td><td colSpan={6}></td>
            {num(tot.amount)}{num(tot.discount)}<td className="num">{fmtMoney(tot.net)}</td><td></td></tr>
        </tbody></table></div>
    </>);
  } else if (tab === "lab-movements") {
    const items = data["lab-request-items"] || [], results = data["lab-results"] || [];
    const rows = (data["lab-requests"] || []).filter((r) => r.is_active !== false && !["ملغي", "أُلغي", "ملغاة", "مرتجعة"].includes(r.status) && inPeriod(r.request_date))
      .sort((a, b) => String(a.request_date).localeCompare(String(b.request_date)) || a.id - b.id);
    const tot = rows.reduce((t, r) => ({ total: t.total + Number(r.total_amount || 0),
      discount: t.discount + Number(r.discount || 0),
      net: t.net + Number(r.net_amount || 0) }), { total: 0, discount: 0, net: 0 });
    const byTest = new Map();
    for (const it of items) {
      if (!rows.some((r) => r.id === it.request)) continue;
      const g = byTest.get(it.test) || { test: it.test, count: 0, amount: 0 };
      g.count += Number(it.quantity ?? 1); g.amount += Number(it.quantity ?? 1) * Number(it.price || 0); byTest.set(it.test, g);
    }
    body = (<>
      <div className="page-help">كشف حركات المختبر والتحاليل: {rows.length} طلب —
        الإجمالي {fmtMoney(tot.total)}، الخصم {fmtMoney(tot.discount)}،
        الصافي {fmtMoney(tot.net)}. اضغط رقم الطلب لفتحه، أو رقم القيد لتتبع أثره في الأستاذ.</div>
      <div className="card table-wrap"><table>
        <thead><tr><th>طلب التحليل</th><th>التاريخ</th><th>المريض</th><th>الطبيب الطالب</th>
          <th>التحاليل</th><th>النتائج</th><th>الدفع</th><th>الإجمالي</th><th>الخصم</th>
          <th>الصافي</th><th>القيد</th></tr></thead>
        <tbody>{rows.map((r) => {
          const its = items.filter((i) => i.request === r.id);
          const res = results.filter((x) => x.request === r.id);
          return <tr key={r.id}>
            <td>{docBtn("lab-requests", r)}</td><td>{r.request_date}</td>
            <td>{nameOf("patients", r.patient)} <button className="link-btn no-print" onClick={() => openPatientStatement(r.patient, "lab")}>كشف المريض</button></td><td>{nameOf("doctors", r.doctor)}</td>
            <td>{its.length ? its.map((i) => `${nameOf("lab-tests", i.test)} × ${i.quantity ?? 1} (${fmtMoney(i.price)})`).join("، ") : "—"}</td>
            <td>{res.length ? res.map((x) =>
              `${nameOf("lab-tests", x.test)}: ${x.result || "—"}`).join("، ") : "لا نتيجة بعد"}</td>
            <td>{r.payment_type || "—"}</td>
            {num(Number(r.total_amount || 0))}{num(Number(r.discount || 0))}
            <td className="num"><b>{fmtMoney(r.net_amount)}</b></td>
            <td>{journalCell("lab-requests", r.id)}</td></tr>; })}
          {!rows.length && <tr><td colSpan={11} className="empty">لا حركات مختبر بهذه الفترة</td></tr>}
          <tr className="totals-row"><td>الإجمالي ({rows.length})</td><td colSpan={6}></td>
            {num(tot.total)}{num(tot.discount)}<td className="num">{fmtMoney(tot.net)}</td><td></td></tr>
        </tbody></table></div>
      <div className="card balance-summary">
        <h2>ملخص حركة كل تحليل</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>التحليل</th><th>عدد المرات</th><th>إجمالي المبلغ</th></tr></thead>
          <tbody>{[...byTest.values()].map((g) => <tr key={g.test}>
            <td>{nameOf("lab-tests", g.test)}</td><td>{g.count}</td>
            <td className="num">{fmtMoney(g.amount)}</td></tr>)}
            {!byTest.size && <tr><td colSpan={3} className="empty">لا بنود تحاليل بعد</td></tr>}
          </tbody></table></div>
      </div>
    </>);
  } else if (tab === "pharmacy-movements") {
    const items = data["pharmacy-invoice-items"] || [];
    const rows = (data["pharmacy-invoices"] || []).filter((r) => r.is_active !== false && !["ملغي", "أُلغي", "ملغاة", "مرتجعة"].includes(r.status) && inPeriod(r.invoice_date))
      .sort((a, b) => String(a.invoice_date).localeCompare(String(b.invoice_date)) || a.id - b.id);
    const tot = rows.reduce((t, r) => ({ total: t.total + Number(r.total_amount || 0),
      discount: t.discount + Number(r.discount || 0),
      net: t.net + Number(r.net_amount || 0) }), { total: 0, discount: 0, net: 0 });
    const byMed = new Map();
    for (const it of items) {
      if (!rows.some((r) => r.id === it.invoice)) continue;
      const g = byMed.get(it.medicine) || { medicine: it.medicine, qty: 0, amount: 0 };
      g.qty += Number(it.quantity || 0);
      g.amount += Number(it.quantity || 0) * Number(it.sale_price || 0);
      byMed.set(it.medicine, g);
    }
    body = (<>
      <div className="page-help">كشف حركات الصيدلية: {rows.length} فاتورة —
        الإجمالي {fmtMoney(tot.total)}، الخصم {fmtMoney(tot.discount)}،
        الصافي {fmtMoney(tot.net)}. اضغط رقم الفاتورة لفتحها، أو رقم القيد لتتبع أثره في الأستاذ.</div>
      <div className="card table-wrap"><table>
        <thead><tr><th>الفاتورة</th><th>التاريخ</th><th>المريض</th><th>الطبيب</th>
          <th>الأدوية</th><th>الدفع</th><th>الإجمالي</th><th>الخصم</th>
          <th>الصافي</th><th>القيد</th></tr></thead>
        <tbody>{rows.map((r) => {
          const its = items.filter((i) => i.invoice === r.id);
          return <tr key={r.id}>
            <td>{docBtn("pharmacy-invoices", r)}</td><td>{r.invoice_date}</td>
            <td>{nameOf("patients", r.patient)} <button className="link-btn no-print" onClick={() => openPatientStatement(r.patient, "pharmacy")}>كشف المريض</button></td><td>{nameOf("doctors", r.doctor)}</td>
            <td>{its.length ? its.map((i) =>
              `${nameOf("medicines", i.medicine)} × ${i.quantity} (${fmtMoney(i.sale_price)})`).join("، ") : "—"}</td>
            <td>{r.payment_type || "—"}</td>
            {num(Number(r.total_amount || 0))}{num(Number(r.discount || 0))}
            <td className="num"><b>{fmtMoney(r.net_amount)}</b></td>
            <td>{journalCell("pharmacy-invoices", r.id)}</td></tr>; })}
          {!rows.length && <tr><td colSpan={10} className="empty">لا حركات صيدلية بهذه الفترة</td></tr>}
          <tr className="totals-row"><td>الإجمالي ({rows.length})</td><td colSpan={5}></td>
            {num(tot.total)}{num(tot.discount)}<td className="num">{fmtMoney(tot.net)}</td><td></td></tr>
        </tbody></table></div>
      <div className="card balance-summary">
        <h2>ملخص حركة كل دواء</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>الدواء</th><th>الكمية المباعة</th><th>إجمالي المبيعات</th></tr></thead>
          <tbody>{[...byMed.values()].map((g) => <tr key={g.medicine}>
            <td>{nameOf("medicines", g.medicine)}</td><td>{g.qty}</td>
            <td className="num">{fmtMoney(g.amount)}</td></tr>)}
            {!byMed.size && <tr><td colSpan={3} className="empty">لا بنود أدوية بعد</td></tr>}
          </tbody></table></div>
      </div>
    </>);
  }

  const exportPdf = () => {
    const label = tabs.find((t) => t[0] === tab)?.[2] || "تقرير محاسبي";
    const oldTitle = document.title;
    document.title = `المركز الطبي - ${label} - ${new Date().toISOString().slice(0, 10)}`;
    document.documentElement.classList.add("pdf-export");
    const cleanup = () => {
      document.title = oldTitle;
      document.documentElement.classList.remove("pdf-export");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
    setTimeout(cleanup, 60000);
  };

  return (
    <section className="reports-page">
      <div className="print-brand" aria-hidden="true">
        <span className="print-logo">&gt;_ issa</span>
        <span className="print-brand-text"><b>نظام المركز الطبي</b>
          <small>{tabs.find((t) => t[0] === tab)?.[2]} • العملة: {curCode || "الكل"} •
            {postedOnly ? " القيود المرحّلة فقط" : " كل القيود"} •
            {new Date().toLocaleDateString("ar-EG")}</small></span>
        <span className="print-seal">تقرير<br/>رسمي</span>
      </div>
      <div className="page-head report-hero">
        <div className="page-title">
          <span className="page-ic report-hero-ic" aria-hidden="true"><ReportIcon name="chart" /></span>
          <div><span className="report-logo">&gt;_ issa</span>
            <h1>التقارير المحاسبية والتتبع</h1>
            <p>ميزانية عمومية • كشوفات حساب وحركات • ميزان مراجعة • أستاذ عام • تتبع</p>
            <div className="report-meta"><span>{tabs.find((t) => t[0] === tab)?.[2]}</span>
              <span>{curCode || "كل العملات"}</span>
              <span>{postedOnly ? "المرحّلة فقط" : "كل القيود"}</span></div></div>
        </div>
        <div className="report-actions">
          <button type="button" className="report-action" onClick={onBack}>
            <span className="report-action-ic"><ReportIcon name="back" /></span>
            <span>رجوع</span></button>
          <button type="button" className="report-action" onClick={() => window.print()}>
            <span className="report-action-ic"><ReportIcon name="print" /></span>
            <span>طباعة</span></button>
          <button type="button" className="report-action pdf-btn" onClick={exportPdf}>
            <span className="report-action-ic"><ReportIcon name="download" /></span>
            <span>تصدير PDF</span></button>
        </div>
      </div>
      {error && <div className="alert">{error}</div>}
      <div className="report-kpis" aria-label="ملخص التقارير">
        <div className="card report-kpi"><span>العملة</span><strong>{curCode || "الكل"}</strong><small>{from || to ? `${from || "البداية"} ← ${to || "اليوم"}` : "كل الفترة"}</small></div>
        <div className="card report-kpi"><span>إجمالي المدين الختامي</span><strong>{fmtMoney(totals.closeD)}</strong><small>{curCode}</small></div>
        <div className="card report-kpi"><span>إجمالي الدائن الختامي</span><strong>{fmtMoney(totals.closeC)}</strong><small>{curCode}</small></div>
        <div className={`card report-kpi ${Math.abs(balanceDiff) < 0.005 ? "ok" : "bad"}`}><span>حالة الميزان</span><strong>{Math.abs(balanceDiff) < 0.005 ? "متوازن" : "يوجد فرق"}</strong><small>{Math.abs(balanceDiff) < 0.005 ? "المدين = الدائن" : fmtMoney(Math.abs(balanceDiff))}</small></div>
        <div className="card report-kpi"><span>القيود</span><strong>{entries.length}</strong><small>{postedCount} مرحّل • {entries.length - postedCount} غير مرحّل</small></div>
      </div>
      <h2 className="report-h">اختر التقرير</h2>
      <div className="report-tabs" role="tablist">
        {tabs.map(([id, icon, label, desc]) => (
          <button key={id} role="tab" aria-selected={tab === id}
                  className={`report-tab ${tab === id ? "active" : ""}`}
                  onClick={() => setTab(id)}>
            <span className="report-tab-ic"><ReportIcon name={icon} /></span>
            <b>{label}</b><small>{desc}</small>
          </button>))}
      </div>
      <h2 className="report-h">الفلاتر</h2>
      <div className="report-filters card">
        <label className="field"><span>العملة</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="">كل العملات (لا يُنصح)</option>
            {data.currencies.map((c) => <option key={c.id} value={c.id}>
              {c.code} - {c.name_ar}</option>)}
          </select></label>
        <label className="field"><span>السنة المالية (للافتتاحي)</span>
          <select value={fiscalYear} onChange={(e) => setFiscalYear(e.target.value)}>
            <option value="">كل السنوات</option>
            {data["fiscal-years"].map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
          </select></label>
        <label className="field"><span>من تاريخ</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="field"><span>إلى تاريخ</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={postedOnly}
          onChange={(e) => setPostedOnly(e.target.checked)} /> المرحّلة فقط تؤثر</label>
        <label className="check"><input type="checkbox" checked={hideZero}
          onChange={(e) => setHideZero(e.target.checked)} /> إخفاء الصفرية</label>
      </div>
      <h2 className="report-h">{tabs.find((t) => t[0] === tab)?.[2]}</h2>
      <div className="report-body">{body}</div>
      <p className="report-print-note"><span dir="ltr">&gt;_ issa</span> • نظام المركز الطبي — تقرير محاسبي • العملة: {curCode || "الكل"} • {postedOnly ? "القيود المرحّلة فقط" : "كل القيود"}</p>
    </section>
  );
}

// ---- Connected workflow queues: reception -> payment -> doctor ->
// lab/radiology/pharmacy -> payment -> execution -> back to doctor. ----
function WorkflowPage({ go, goCreate, notify, onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const eps = ["bookings", "patients", "doctors", "clinics",
      "lab-requests", "radiology-requests", "pharmacy-invoices",
      "booking-items", "lab-request-items", "radiology-request-items",
      "pharmacy-invoice-items", "lab-tests", "radiology-services",
      "medicines"];
    const rows = await Promise.all(eps.map((ep) =>
      request(`/${ep}/?page_size=500`).then(listOf)));
    const next = Object.fromEntries(eps.map((ep, i) => [ep, rows[i]]));
    for (const ep of eps) { pageCache.set(ep, next[ep]);
      optionsCache.set(ep, next[ep]); }
    setData(next); setError("");
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  const nameOf = (ep, id) => {
    const row = (data?.[ep] || []).find((r) => r.id === Number(id));
    return row ? labelOf(row) : id ? `#${id}` : "—";
  };
  const patchDoc = async (endpoint, doc, patch, message) => {
    const key = `${endpoint}-${doc.id}`;
    if (busy) return;
    setBusy(key); setError("");
    try {
      const saved = await request(`/${endpoint}/${doc.id}/`,
        { method: "PATCH", body: JSON.stringify(patch) });
      const merged = { ...doc, ...patch, ...saved };
      if (["bookings", ...ORDER_ENDPOINTS].includes(endpoint))
        await syncDocJournal(endpoint, merged);
      if (endpoint === "pharmacy-invoices" && patch.status === "مصروفة") {
        pageCache.delete("medicines"); optionsCache.delete("medicines");
        rowsCache.delete("medicines");
        if (merged.booking)
          await request(`/bookings/${merged.booking}/`, { method: "PATCH",
            body: JSON.stringify({ status: "عودة للطبيب" }) });
      }
      await load();
      notify(message);
    } catch (e) { setError(e.message); }
    finally { setBusy(""); }
  };
  const confirm = (endpoint, doc) => {
    try {
      patchDoc(endpoint, doc, confirmPaymentPatch(endpoint, doc),
        endpoint === "bookings"
          ? "تم تأكيد الدفع وتوجيه المريض للطبيب"
          : "تم تأكيد الدفع وتوجيه الطلب للقسم");
    } catch (e) { setError(e.message); }
  };
  const today = new Date().toISOString().slice(0, 10);
  const order = (booking, endpoint) => {
    try { goCreate(endpoint, orderPrefill(booking, endpoint, today)); }
    catch (e) { setError(e.message); }
  };
  const queues = buildQueues(data || {});
  // Requested items by name, so reception/lab/radiology/pharmacy see
  // exactly what the doctor ordered — not only the total.
  const itemsOf = (endpoint, doc) => {
    const cfg = {
      "bookings": ["booking-items", "booking", "clinic", "clinics", "price"],
      "lab-requests": ["lab-request-items", "request", "test", "lab-tests", "price"],
      "radiology-requests": ["radiology-request-items", "request", "service", "radiology-services", "price"],
      "pharmacy-invoices": ["pharmacy-invoice-items", "invoice", "medicine", "medicines", "sale_price"],
    }[endpoint];
    if (!cfg) return [];
    const [child, parent, item, catalog, priceField] = cfg;
    const rows = (data?.[child] || []).filter(
      (r) => Number(r[parent]) === Number(doc.id));
    if (rows.length) return rows.map((r) => {
      const qty = Number(r.quantity || 1);
      const unit = r.unit ? ` ${r.unit}` : "";
      const price = Number(r[priceField] || 0);
      return `${nameOf(catalog, r[item])} × ${qty}${unit}` +
        (price ? ` — ${fmtMoney(qty * price)}` : "");
    });
    if (endpoint === "bookings" && doc.clinic)
      return [nameOf("clinics", doc.clinic)];
    if (endpoint === "radiology-requests" && doc.service)
      return [nameOf("radiology-services", doc.service)];
    return [];
  };
  const docCard = (endpoint, doc, actions) => {
    const patient = (data?.patients || []).find(
      (r) => r.id === Number(doc.patient));
    const items = itemsOf(endpoint, doc);
    return (
    <article className="card workflow-card" key={`${endpoint}-${doc.id}`}>
      <div className="workflow-card-head">
        <b>{doc.code || `#${doc.id}`}</b>
        <span className="badge warn"><i />{doc.status || "—"}</span>
      </div>
      <p>المريض: <b>{nameOf("patients", doc.patient)}</b>
        {patient?.blood_type ? ` • فصيلة الدم ${patient.blood_type}` : ""}
        {patient?.health_status ? ` • ${patient.health_status}` : ""}</p>
      <p>الطبيب: {nameOf("doctors", doc.doctor)}
        {doc.clinic ? ` • العيادة ${nameOf("clinics", doc.clinic)}` : ""}
        {doc.booking ? ` • الحجز ${nameOf("bookings", doc.booking)}` : ""}</p>
      {items.length > 0 && <div className="workflow-items">
        <b>{endpoint === "bookings" ? "الخدمة:" : "المطلوب:"}</b>
        <ul>{items.map((line, i) => <li key={i}>{line}</li>)}</ul>
      </div>}
      {doc.initial_diagnosis &&
        <p>التشخيص الأولي: {doc.initial_diagnosis}</p>}
      <p>{doc.payment_type || "نقدًا"} • الصافي {fmtMoney(docNet(doc))}
        {" "}• حصة المريض {fmtMoney(patientDue(doc))}
        {" "}• المدفوع {fmtMoney(doc.paid_amount)}</p>
      <div className="workflow-actions">{actions}</div>
    </article>);
  };
  const section = (title, hint, cards) => (
    <section className="module-group">
      <h2>{title} <span className="badge info"><i />{cards.length}</span></h2>
      <p className="workflow-hint">{hint}</p>
      {cards.length ? <div className="workflow-grid">{cards}</div>
        : <div className="card workflow-empty">لا يوجد مرضى/طلبات هنا الآن</div>}
    </section>);
  return (
    <section>
      <div className="page-head">
        <div className="page-title">
          <span className="page-ic" aria-hidden="true">🔄</span>
          <div><h1>سير العمل المترابط</h1>
            <p>الاستقبال ← تأكيد الدفع ← الطبيب ← المختبر/الأشعة/الصيدلية
              ← تأكيد الدفع ← التنفيذ/الصرف ← عودة للطبيب</p></div>
        </div>
        <div className="page-actions">
          <button type="button" className="back-btn" onClick={onBack}>
            <span aria-hidden="true">→</span> رجوع</button>
          <button className="primary" onClick={() => go("bookings")}>
            ＋ حجز استقبال</button>
        </div>
      </div>
      {error && <div className="alert">{error}</div>}
      {!data && !error && <div className="card workflow-empty">
        جارٍ تحميل قوائم سير العمل…</div>}
      {data && <>
        {section("١) الاستقبال — بانتظار تأكيد الدفع",
          "أكّد دفع الحجز فينتقل المريض مباشرة إلى قائمة الطبيب.",
          queues.reception.map((b) => docCard("bookings", b, <>
            <button className="primary small" disabled={busy}
              onClick={() => confirm("bookings", b)}>
              تأكيد الدفع وتوجيه للطبيب</button>
            <button disabled={busy} onClick={() => go("bookings")}>
              فتح الحجوزات</button>
          </>)))}
        {section("٢) الطبيب — مرضى جاهزون",
          "اطلب مختبرًا أو أشعة أو علاجًا؛ الطلب يرتبط بالحجز ويذهب أولًا لتأكيد الدفع.",
          queues.doctor.map((b) => docCard("bookings", b, <>
            <button className="primary small" disabled={busy}
              onClick={() => order(b, "lab-requests")}>طلب مختبر</button>
            <button className="primary small" disabled={busy}
              onClick={() => order(b, "radiology-requests")}>طلب أشعة</button>
            <button className="primary small" disabled={busy}
              onClick={() => order(b, "pharmacy-invoices")}>طلب صيدلية</button>
            <button disabled={busy} onClick={() => goCreate("diagnoses", {
              booking: b.id, patient: b.patient, doctor: b.doctor })}>
              تشخيص</button>
            <button disabled={busy} onClick={() => patchDoc("bookings", b,
              { status: "استكمال" }, "تم استكمال زيارة المريض")}>
              إنهاء الزيارة</button>
          </>)))}
        {section("٣) تأكيد دفع طلبات الأقسام",
          "طلبات الطبيب لا تُنفّذ ولا تُصرف قبل تأكيد الدفع هنا.",
          queues.payment.map(({ endpoint, doc }) => docCard(endpoint, doc, <>
            <button className="primary small" disabled={busy}
              onClick={() => confirm(endpoint, doc)}>
              تأكيد الدفع وتوجيه للقسم</button>
            <button disabled={busy} onClick={() => go(endpoint)}>
              فتح الطلب</button>
          </>)))}
        {section("٤) المختبر — جاهز للتنفيذ",
          "إدخال النتيجة ينفّذ الطلب ويعيد المريض للطبيب تلقائيًا.",
          queues.lab.map((d) => docCard("lab-requests", d, <>
            <button className="primary small" disabled={busy}
              onClick={() => {
                const item = (data["lab-request-items"] || [])
                  .find((r) => Number(r.request) === Number(d.id));
                goCreate("lab-results", { request: d.id,
                  test: item?.test || null, result_date: today,
                  executed_doctor: d.doctor || null });
              }}>تنفيذ وإدخال نتيجة</button>
          </>)))}
        {section("٥) الأشعة — جاهز للتنفيذ",
          "إدخال النتيجة ينفّذ الطلب ويعيد المريض للطبيب تلقائيًا.",
          queues.radiology.map((d) => docCard("radiology-requests", d, <>
            <button className="primary small" disabled={busy}
              onClick={() => goCreate("radiology-results", {
                request: d.id, result_date: today,
                executed_doctor: d.doctor || null })}>
              تنفيذ وإدخال نتيجة</button>
          </>)))}
        {section("٦) الصيدلية — جاهزة للصرف",
          "الصرف ينقص المخزون ويرحّل القيد ويعيد المريض للطبيب.",
          queues.pharmacy.map((d) => docCard("pharmacy-invoices", d, <>
            <button className="primary small" disabled={busy}
              onClick={() => patchDoc("pharmacy-invoices", d,
                { status: "مصروفة", payment_confirmed: true },
                "تم صرف العلاج وتحديث المخزون والقيد")}>
              صرف العلاج</button>
          </>)))}
        {section("٧) بانتظار النتائج / الأقسام",
          "مرضى عند المختبر أو الأشعة أو الصيدلية ولم يعودوا للطبيب بعد.",
          queues.waitingResults.map((b) => docCard("bookings", b, <>
            <button disabled={busy} onClick={() => patchDoc("bookings", b,
              { status: "عودة للطبيب" }, "عاد المريض إلى قائمة الطبيب")}>
              عودة للطبيب</button>
          </>)))}
      </>}
    </section>
  );
}

const Dashboard = memo(function Dashboard({ go }) {
  const [data, setData] = useState(dashCache);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    request("/dashboard/")
      .then(d=>{ if (!live) return; dashCache=d; setData(d); setError(""); prefetchIdle(); })
      // Keep the last good counts on screen; never replace them with
      // zeros/local seed values because one request was slow.
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [retry]);
  const cards = [
    ["chart-accounts", "حسابات الدليل المحاسبي", data?.chart_accounts],
    ["account-balances", "أرصدة مسجلة", data?.account_balances],
    ["customers", "العملاء", data?.customers],
    ["insurance-companies", "شركات التأمين", data?.insurance_companies],
    ["patients", "المرضى", data?.patients],
    ["bookings", "الحجوزات", data?.bookings],
    ["doctors", "الأطباء", data?.doctors],
    ["medicines", "الأدوية", data?.medicines],
  ];
  return (
    <section>
      <div className="hero">
        <div><span className="hero-logo">&gt;_ issa</span>
          <h1>لوحة تحكم المركز الطبي</h1>
          <p>الأستاذ العام أولًا — المحاسبة والعيادة والأشعة والمختبر والصيدلية والاستقبال في نظام واحد خفيف وسريع.</p></div>
        <div className="hero-orb">✚</div>
      </div>
      {error && <div className="alert">{error}{" "}
        <button type="button" className="primary small"
          onClick={() => setRetry((n) => n + 1)}>إعادة المحاولة</button></div>}
      <div className="stats">
        {cards.map(([endpoint, label, value]) => (
          <button key={endpoint} className="card stat" onClick={() => go(endpoint)}>
            <span>{label}</span>
            <strong>{value ?? "…"}</strong>
          </button>
        ))}
      </div>
      <section className="module-group">
        <h2><span className="group-ic">🔄</span>سير العمل</h2>
        <div className="modules">
          <button className="card module report-module"
                  onClick={() => go("workflow")}>
            <span className="module-ic">🔄</span>
            <b>سير العمل المترابط</b>
            <small>الاستقبال ← تأكيد الدفع ← الطبيب ← الأقسام ← عودة للطبيب</small>
          </button>
        </div>
      </section>
      <section className="module-group">
        <h2><span className="group-ic">📊</span>التقارير والتتبع</h2>
        <div className="modules">
          <button className="card module report-module" onClick={() => go("reports")}>
            <span className="module-ic report-module-ic"><ReportIcon name="chart" /></span>
            <b>التقارير المحاسبية</b>
            <small>ميزانية عمومية • كشوفات الحجوزات والمختبر والصيدلية • تتبع القيود</small>
          </button>
        </div>
      </section>
      {GROUPS.map(([group, items]) => (
        <section key={group} className="module-group">
          <h2><span className="group-ic">{GROUP_ICONS[group] || "✚"}</span>{group}</h2>
          <div className="modules">
            {items.map(([endpoint, title]) => (
              <button key={endpoint} className="card module" onClick={() => go(endpoint)}>
                <span className="module-ic">{iconOf(endpoint)}</span><span>{title}</span>
              </button>))}
          </div>
        </section>))}
      <div className="card balance-summary">
        <h2>ملخص أرصدة الأستاذ العام</h2>
        {Object.entries(data?.balances_by_currency || {}).map(([code, t]) => (
          <p key={code}>{code} — مدين: <b>{t.debit.toLocaleString("en-US")}</b> • دائن: <b>{t.credit.toLocaleString("en-US")}</b></p>))}
        {!data?.balances_by_currency && <p>…</p>}
        <p>مستويات الدليل المحاسبي: <b>{data?.chart_levels ?? "…"}</b></p>
      </div>
    </section>
  );
});

export default function App() {
  const initialPage = () => {
    const hash = window.location.hash.replace(/^#\/?/, "");
    return ["dashboard", "reports", "workflow"].includes(hash) || ENTITIES[hash] ? hash : "dashboard";
  };
  const [page, setPage] = useState(initialPage);
  const historyDepth = useRef(0);
  const [dark, setDark] = useState(() => localStorage.getItem("mc-theme")==="dark");
  const [menu, setMenu] = useState(false);
  const [openGroups, setOpenGroups] = useState(() => new Set(GROUPS[0] ? [GROUPS[0][0]] : []));
  const toggleGroup=(group)=>setOpenGroups(prev=>{const next=new Set(prev);next.has(group)?next.delete(group):next.add(group);return next;});
  const showPage=(x)=>{setPage(x);setMenu(false);
    const owner=GROUPS.find(([,items])=>items.some(([endpoint])=>endpoint===x));
    if(owner) setOpenGroups(prev=>new Set(prev).add(owner[0]));};
  const pageRef = useRef(page); pageRef.current = page;
  const goPage = useCallback((x)=>{
    if (x === pageRef.current) { setMenu(false); return; }
    historyDepth.current += 1;
    window.history.pushState({ mcPage: x, mcDepth: historyDepth.current }, "", `#${x}`);
    setPage(x); setMenu(false);
    const owner=GROUPS.find(([,items])=>items.some(([endpoint])=>endpoint===x));
    if(owner) setOpenGroups(prev=>new Set(prev).add(owner[0]));
  }, []);
  const goBack=()=>{
    if (menu) { setMenu(false); return; }
    if (historyDepth.current > 0) { window.history.back(); return; }
    if (page !== "dashboard") goPage("dashboard");
  };
  const [trace, setTrace] = useState(null);
  const [entityFocus, setEntityFocus] = useState({ term: "", nonce: 0, prefill: null });
  const goEntity = (endpoint, term) => {
    setEntityFocus({ term: term || "", nonce: Date.now(), prefill: null });
    goPage(endpoint);
  };
  const goCreate = (endpoint, prefill) => {
    setEntityFocus({ term: "", nonce: Date.now(), prefill });
    goPage(endpoint);
  };
  const onTrace = (endpoint, row) => {
    if (endpoint === "source") {
      const src = sourceEndpointOf(row);
      if (src) goEntity(src.endpoint, String(src.id));
      return;
    }
    if (endpoint === "journal-entries")
      setTrace({ tab: "journal", entryId: row.id, nonce: Date.now() });
    else if (endpoint === "chart-accounts")
      setTrace({ tab: "statement", accountId: row.id, nonce: Date.now() });
    else
      setTrace({ tab: "trace", sourceEndpoint: endpoint, sourceId: row.id, nonce: Date.now() });
    goPage("reports");
  };
  useEffect(() => {
    window.history.replaceState({ mcPage: page, mcDepth: 0 }, "", `#${page}`);
    const onPopState = (event) => {
      const target = event.state?.mcPage;
      historyDepth.current = Number(event.state?.mcDepth) || 0;
      showPage(["dashboard", "reports", "workflow"].includes(target) || ENTITIES[target] ? target : "dashboard");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // Run once: seed the current entry, then browser Back drives page state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [toast, setToast] = useState("");
  const notify = (message) => {
    setToast(message);
    setTimeout(() => setToast(""), 3000);
  };
  return (
    <div className={`layout ${dark ? "dark" : ""} ${menu ? "menu-open" : ""}`} dir="rtl">
      <div className="scrim" onClick={() => setMenu(false)} />
      <aside>
        <div className="brand">
          <span className="logo">&gt;_</span>
          <div>
            <b>المركز الطبي</b>
            <small className="issa">&gt;_ issa</small>
          </div>
        </div>
        <button className={page === "dashboard" ? "nav active" : "nav"}
                onClick={() => goPage("dashboard")}>
          <span className="nav-ic">🏠</span>لوحة التحكم
        </button>
        <button className={page === "workflow" ? "nav active" : "nav"}
                onClick={() => goPage("workflow")}>
          <span className="nav-ic">🔄</span>سير العمل المترابط
        </button>
        <button className={page === "reports" ? "nav active" : "nav"}
                onClick={() => goPage("reports")}>
          <span className="nav-ic">📊</span>التقارير المحاسبية والتتبع
        </button>
        {GROUPS.map(([group, items]) => { const open=openGroups.has(group); return (
          <div key={group} className={open ? "nav-group open" : "nav-group"}>
            <button type="button" className="group-title" aria-expanded={open}
                    onClick={() => toggleGroup(group)}>
              <span className="group-ic">{GROUP_ICONS[group] || "✚"}</span>{group}
            </button>
            <div className="accordion" aria-hidden={!open}>
              <div className="accordion-inner">
                {items.map(([endpoint, title]) => (
                  <button key={endpoint} tabIndex={open ? 0 : -1}
                          className={page === endpoint ? "nav active" : "nav"}
                          onClick={() => goPage(endpoint)}>
                    <span className="nav-ic">{iconOf(endpoint)}</span>{title}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ); })}
        <footer>© issa</footer>
      </aside>
      <main>
        <header>
          <button className="burger" aria-label="القائمة" aria-expanded={menu} onClick={() => setMenu(!menu)}>☰</button>
          <span className="crumbs">المحاسبة • العيادة • الأشعة • المختبر • الصيدلية • الاستقبال</span>
          <span className="header-spacer" />
          <button className="theme-btn" onClick={() => { const v=!dark; setDark(v); localStorage.setItem("mc-theme", v?"dark":"light"); }}>
            {dark ? "☀️ نهاري" : "🌙 ليلي"}
          </button>
        </header>
        <div key={`${page}-${entityFocus.nonce}-${trace?.nonce || 0}`} className="page-enter">
          {page === "dashboard"
            ? <Dashboard go={goPage} />
            : page === "workflow"
              ? <WorkflowPage go={goPage} goCreate={goCreate}
                              notify={notify} onBack={goBack} />
              : page === "reports"
              ? <ReportsPage go={goCreate} goEntity={goEntity} trace={trace} onBack={goBack} />
              : <EntityPage entity={ENTITIES[page]} notify={notify} onBack={goBack}
                            onTrace={onTrace} initialSearch={entityFocus.term}
                            prefill={entityFocus.prefill} />}
        </div>
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
