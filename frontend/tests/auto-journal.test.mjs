// Focused logic test for automatic journal posting.
// Run: node frontend/tests/auto-journal.test.mjs
import assert from "node:assert/strict";
import { planAutoJournal, syncAutoJournal, removeAutoJournal }
  from "../src/autoJournal.js";

// Minimal chart: parents + the level-6 leaves auto-posting uses.
const A = (id, code, level, parent = null, name = code) =>
  ({ id, code, level, parent, name, nature: "مدين", is_active: true });
const chart = [
  A(1, "12", 2), A(2, "1210101", 5), A(3, "1210101001", 6, 2, "الصندوق"),
  A(4, "1210101002", 6, 2, "جوالي"), A(5, "1220101001", 6, null, "البنك"),
  A(6, "1250101001", 6, null, "ذمم مرضى"),
  A(7, "1230101001", 6, null, "المخزون"),
  A(8, "2220102001", 6, null, "ذمم موردين"),
  A(9, "2220101001", 6, null, "المتحدة للتأمين"),
  A(10, "4110101", 5), A(11, "4110101001", 6, 10, "إيراد حجوزات"),
  A(12, "4110101002", 6, 10, "إيراد مختبر"),
  A(13, "4110101003", 6, 10, "إيراد صيدلية"),
  A(14, "4110101004", 6, 10, "إيراد أشعة"),
  A(15, "1250101009", 6, null, "حساب عميل"),
  A(16, "2220102009", 6, null, "حساب مورد"),
];
const refs = {
  chart,
  paymentMethods: [
    { id: 1, name: "صندوق", method_type: "صندوق", account: 2 }, // level-5!
    { id: 2, name: "جوالي", method_type: "محفظة", account: null },
    { id: 3, name: "بنك الكريمي", method_type: "بنك", account: 5 },
  ],
  insuranceCompanies: [{ id: 1, name_ar: "المتحدة", account: 9 }],
  customers: [{ id: 1, name_ar: "عميل", account: 15 }],
  suppliers: [{ id: 1, name_ar: "مورد", account: 16 },
              { id: 2, name_ar: "مورد بلا حساب", account: null }],
  currencies: [{ id: 1, code: "YER" }],
};

// In-memory API with the same shape App.jsx wires to request().
function fakeApi() {
  const db = { "journal-entries": [], "journal-lines": [] };
  let seq = 0;
  return {
    db,
    list: async (ep) => db[ep].map((r) => ({ ...r })),
    create: async (ep, body) => {
      const row = { ...body, id: ++seq }; db[ep].push(row); return { ...row };
    },
    update: async (ep, id, body) => {
      const row = db[ep].find((r) => r.id === id);
      Object.assign(row, body); return { ...row };
    },
    remove: async (ep, id) => {
      db[ep] = db[ep].filter((r) => r.id !== id); return {};
    },
  };
}
const totals = (api, entryId) => {
  const lines = api.db["journal-lines"].filter((l) => l.entry === entryId);
  return { lines,
    debit: lines.reduce((t, l) => t + l.debit, 0),
    credit: lines.reduce((t, l) => t + l.credit, 0) };
};
const lineOf = (api, entryId, code) => {
  const acc = chart.find((a) => a.code === code);
  return api.db["journal-lines"]
    .find((l) => l.entry === entryId && l.account === acc.id);
};
const assertLevel6 = (api) => {
  for (const l of api.db["journal-lines"]) {
    const acc = chart.find((a) => a.id === l.account);
    assert.equal(acc.level, 6, `line account ${acc.code} not level 6`);
    assert.ok((l.debit > 0) !== (l.credit > 0), "line one-sided");
  }
};
let passed = 0;
const ok = (name, detail) => { passed++; console.log(`PASS ${name}: ${detail}`); };

// 1) Cash booking 5,000 fully paid (payment method points at level-5).
{
  const api = fakeApi();
  const doc = { id: 1, code: "BKG-0001", booking_date: "2026-12-17",
    payment_type: "نقدًا", payment_method: 1, amount: 5000, discount: 0,
    net_amount: 5000, paid_amount: 5000, status: "استكمال", is_active: true };
  const r = await syncAutoJournal(api, "bookings", doc, refs);
  const t = totals(api, r.entry.id);
  assert.equal(r.action, "created");
  assert.equal(t.debit, 5000); assert.equal(t.credit, 5000);
  assert.equal(lineOf(api, r.entry.id, "1210101001").debit, 5000);
  assert.equal(lineOf(api, r.entry.id, "4110101001").credit, 5000);
  assert.equal(r.entry.is_posted, true);
  assert.equal(r.entry.source_type, "حجز واستقبال");
  assert.equal(r.entry.source_id, 1);
  assertLevel6(api);
  ok("cash booking", `Dr cash 5000 = Cr revenue 5000, entry ${r.entry.code}`);

  // 2) Idempotent re-save: same doc again -> still ONE entry, same id.
  const r2 = await syncAutoJournal(api, "bookings", doc, refs);
  assert.equal(r2.action, "updated");
  assert.equal(api.db["journal-entries"].length, 1);
  assert.equal(r2.entry.id, r.entry.id);
  assert.equal(totals(api, r.entry.id).debit, 5000);
  ok("idempotent re-save", "1 entry, same id, debit still 5000");

  // 3) Edit updates amounts: net 5,000 -> 4,500 (discount 500), paid 4,500.
  const edited = { ...doc, discount: 500, net_amount: 4500, paid_amount: 4500 };
  const r3 = await syncAutoJournal(api, "bookings", edited, refs);
  assert.equal(api.db["journal-entries"].length, 1);
  assert.equal(totals(api, r3.entry.id).debit, 4500);
  assert.equal(totals(api, r3.entry.id).credit, 4500);
  ok("edit updates", "Dr=Cr=4500 after discount edit, still 1 entry");

  // 4) Cancel removes the entry and its lines.
  const r4 = await syncAutoJournal(api, "bookings",
    { ...edited, status: "ملغي" }, refs);
  assert.equal(r4.action, "removed");
  assert.equal(api.db["journal-entries"].length, 0);
  assert.equal(api.db["journal-lines"].length, 0);
  ok("cancel removes", "entry + lines gone");
}

// 5) Insurance 80/20 lab: net 4,500, patient paid 900.
{
  const api = fakeApi();
  const doc = { id: 2, code: "LREQ-0002", request_date: "2026-12-17",
    payment_type: "تأمين", insurance_company: 1, insurance_pay_rate: 80,
    payment_method: 1, total_amount: 4500, discount: 0, net_amount: 4500,
    paid_amount: 900, status: "نُفّذ", is_active: true };
  const r = await syncAutoJournal(api, "lab-requests", doc, refs);
  const t = totals(api, r.entry.id);
  assert.equal(t.debit, 4500); assert.equal(t.credit, 4500);
  assert.equal(lineOf(api, r.entry.id, "1210101001").debit, 900);
  assert.equal(lineOf(api, r.entry.id, "2220101001").debit, 3600);
  assert.equal(lineOf(api, r.entry.id, "4110101002").credit, 4500);
  assert.equal(r.plan.totals.insuranceShare, 3600);
  assert.equal(r.plan.totals.patientShare, 900);
  assertLevel6(api);
  ok("insurance 80/20", "Dr cash 900 + Dr المتحدة 3600 = Cr lab revenue 4500");

  // Insurance patient paid only 400 of his 900 share -> 500 receivable.
  const r2 = await syncAutoJournal(api, "lab-requests",
    { ...doc, paid_amount: 400 }, refs);
  assert.equal(lineOf(api, r2.entry.id, "1210101001").debit, 400);
  assert.equal(lineOf(api, r2.entry.id, "2220101001").debit, 3600);
  assert.equal(lineOf(api, r2.entry.id, "1250101001").debit, 500);
  assert.equal(totals(api, r2.entry.id).debit, 4500);
  ok("insurance partial patient share",
    "Dr cash 400 + Dr تأمين 3600 + Dr ذمم 500 = 4500");
}

// 6) Credit (آجل) pharmacy with customer account: net 1,500, paid 500.
{
  const api = fakeApi();
  const doc = { id: 3, code: "PHINV-0009", invoice_date: "2026-12-17",
    payment_type: "آجل", customer: 1, payment_method: 1,
    total_amount: 1500, discount: 0, net_amount: 1500, paid_amount: 500,
    status: "مصروفة", is_active: true };
  const r = await syncAutoJournal(api, "pharmacy-invoices", doc, refs);
  assert.equal(lineOf(api, r.entry.id, "1210101001").debit, 500);
  assert.equal(lineOf(api, r.entry.id, "1250101009").debit, 1000);
  assert.equal(lineOf(api, r.entry.id, "4110101003").credit, 1500);
  assert.equal(totals(api, r.entry.id).debit, 1500);
  assertLevel6(api);
  ok("partial credit", "Dr cash 500 + Dr customer GL 1000 = Cr pharmacy 1500");

  // 7) Delete removes entry + lines.
  const removed = await removeAutoJournal(api, "pharmacy-invoices", 3);
  assert.equal(removed, 1);
  assert.equal(api.db["journal-entries"].length, 0);
  assert.equal(api.db["journal-lines"].length, 0);
  ok("delete removes", "1 entry removed with its lines");
}

// 8) Purchase: net 10,000 (9,500 + tax 500), paid 4,000 by bank, supplier GL.
{
  const api = fakeApi();
  const doc = { id: 4, code: "PINV-0001", invoice_date: "2026-12-17",
    payment_type: "آجل", payment_method: 3, supplier: 1, currency: 1,
    total_amount: 9500, discount: 0, tax: 500, net_amount: 10000,
    paid_amount: 4000, is_active: true };
  const r = await syncAutoJournal(api, "purchase-invoices", doc, refs);
  const t = totals(api, r.entry.id);
  assert.equal(t.debit, 10000); assert.equal(t.credit, 10000);
  assert.equal(lineOf(api, r.entry.id, "1230101001").debit, 10000);
  assert.equal(lineOf(api, r.entry.id, "1220101001").credit, 4000);
  assert.equal(lineOf(api, r.entry.id, "2220102009").credit, 6000);
  assertLevel6(api);
  ok("purchase partial", "Dr inventory 10000 = Cr bank 4000 + Cr supplier 6000");

  // Supplier without GL account -> generic supplier payable; cash full pay.
  const r2 = await syncAutoJournal(api, "purchase-invoices",
    { ...doc, id: 5, code: "PINV-0002", supplier: 2, payment_method: 1,
      payment_type: "نقدًا", paid_amount: 10000 }, refs);
  assert.equal(lineOf(api, r2.entry.id, "1210101001").credit, 10000);
  assert.equal(lineOf(api, r2.entry.id, "2220102001"), undefined);
  assert.equal(totals(api, r2.entry.id).credit, 10000);
  ok("purchase cash full", "Dr inventory 10000 = Cr cash 10000, no payable");
}

// 9) Wallet radiology: net 10,000, paid 10,000 via جوالي (no GL on method).
{
  const api = fakeApi();
  const doc = { id: 6, code: "RREQ-0001", request_date: "2026-12-17",
    payment_type: "محفظة", payment_method: 2, price: 10000, discount: 0,
    net_amount: 10000, paid_amount: 10000, status: "نُفّذ", is_active: true };
  const r = await syncAutoJournal(api, "radiology-requests", doc, refs);
  assert.equal(lineOf(api, r.entry.id, "1210101002").debit, 10000);
  assert.equal(lineOf(api, r.entry.id, "4110101004").credit, 10000);
  assertLevel6(api);
  ok("wallet radiology", "Dr wallet leaf 10000 = Cr radiology revenue 10000");
}

// 10) Duplicate linked entries collapse to one (manual + auto double-count).
{
  const api = fakeApi();
  const doc = { id: 7, code: "BKG-0007", booking_date: "2026-12-17",
    payment_type: "نقدًا", payment_method: 1, amount: 5000, discount: 0,
    net_amount: 5000, paid_amount: 5000, status: "استكمال", is_active: true };
  await syncAutoJournal(api, "bookings", doc, refs);
  const dup = await api.create("journal-entries", {
    code: "JE-9999", entry_date: "2026-12-17", description: "يدوي مكرر",
    source_type: "حجز واستقبال", source_id: 7, currency: 1,
    is_posted: true, is_active: true });
  await api.create("journal-lines",
    { entry: dup.id, account: 3, debit: 5000, credit: 0, note: "" });
  assert.equal(api.db["journal-entries"].length, 2);
  await syncAutoJournal(api, "bookings", doc, refs);
  assert.equal(api.db["journal-entries"].length, 1);
  const only = api.db["journal-entries"][0];
  assert.equal(totals(api, only.id).debit, 5000);
  ok("duplicates collapse", "2 linked entries -> 1, debit 5000 (no double)");
}

// 11) Missing level-6 revenue account refuses with Arabic error; zero doc
//     and returned pharmacy remove instead of posting.
{
  const noRevenue = { ...refs, chart: chart.filter((a) => a.code !== "4110101002") };
  assert.throws(() => planAutoJournal("lab-requests",
    { id: 8, request_date: "2026-12-17", payment_type: "نقدًا",
      net_amount: 100, paid_amount: 100, status: "نُفّذ", is_active: true },
    noRevenue), /المستوى السادس/);
  const zero = planAutoJournal("bookings",
    { id: 9, booking_date: "2026-12-17", payment_type: "نقدًا",
      net_amount: 0, paid_amount: 0, status: "حجز", is_active: true }, refs);
  assert.equal(zero.action, "remove");
  const returned = planAutoJournal("pharmacy-invoices",
    { id: 10, invoice_date: "2026-12-17", payment_type: "نقدًا",
      net_amount: 750, paid_amount: 750, status: "مرتجعة", is_active: true },
    refs);
  assert.equal(returned.action, "remove");
  ok("guards", "missing leaf throws Arabic; zero/returned -> remove plan");
}

console.log(`\nAll ${passed} auto-journal checks passed.`);
