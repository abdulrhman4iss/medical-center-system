// Automatic balanced journal posting for operation documents.
//
// Every saved document (booking / lab / radiology / pharmacy / purchase)
// gets exactly ONE linked, posted journal entry (source_type + source_id),
// so the document is traceable to the GL and back. Re-saving updates that
// entry in place instead of duplicating it; cancelling, returning,
// deactivating or deleting the document removes the entry. All lines sit
// on level-6 leaf accounts only.
//
// This module is pure logic + an API-callback orchestrator so it can be
// unit-tested in Node (frontend/tests/auto-journal.test.mjs) and wired to
// the app's request() layer, which makes it work identically on Supabase,
// the Django API and the local-storage fallback.

export const AUTO_JOURNAL_DOCS = {
  bookings: { sourceType: "حجز واستقبال", dateField: "booking_date",
    revenueCode: "4110101001", revenueLabel: "إيرادات الحجوزات والعيادات",
    cancelled: ["ملغي"], pending: ["بانتظار تأكيد الدفع", "حجز"] },
  "lab-requests": { sourceType: "طلب مختبر", dateField: "request_date",
    revenueCode: "4110101002", revenueLabel: "إيرادات المختبر والتحاليل",
    cancelled: ["أُلغي"], pending: ["بانتظار تأكيد الدفع"] },
  "pharmacy-invoices": { sourceType: "فاتورة صيدلية", dateField: "invoice_date",
    revenueCode: "4110101003", revenueLabel: "إيرادات الصيدلية",
    cancelled: ["ملغاة", "مرتجعة"], pending: ["بانتظار تأكيد الدفع", "جاهزة للصرف"] },
  "radiology-requests": { sourceType: "طلب أشعة", dateField: "request_date",
    revenueCode: "4110101004", revenueLabel: "إيرادات الأشعة",
    cancelled: ["أُلغي"], pending: ["بانتظار تأكيد الدفع"] },
  "purchase-invoices": { sourceType: "فاتورة شراء", dateField: "invoice_date",
    cancelled: [] },
};

// Level-6 accounts the auto-posting relies on. They are seeded in
// supabase/schema.sql and in the frontend local seed (App.jsx seedDb);
// if one is missing on the live chart the save is refused with a clear
// Arabic message instead of posting to a wrong/non-leaf account.
export const AUTO_ACCOUNT_CODES = {
  cash: "1210101001",        // الصندوق الرئيسي — رصيد
  wallet: "1210101002",      // المحافظ الإلكترونية — جوالي
  bank: "1220101001",        // البنوك — رصيد
  receivable: "1250101001",  // ذمم مرضى وعملاء — مستحقات
  inventory: "1230101001",   // مخزون الصيدلية والأصناف — رصيد
  supplierPayable: "2220102001", // ذمم موردين — مستحقات
  revenue: ["4110101001", "4110101002", "4110101003", "4110101004"],
};

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function docNet(endpoint, doc) {
  if (doc?.net_amount != null && doc.net_amount !== "")
    return Math.max(0, round2(doc.net_amount));
  const total = num(doc?.amount ?? doc?.total_amount ?? doc?.price);
  const tax = endpoint === "purchase-invoices" ? num(doc?.tax) : 0;
  return Math.max(0, round2(total - num(doc?.discount) + tax));
}

export function isCancelledDoc(endpoint, doc) {
  const cfg = AUTO_JOURNAL_DOCS[endpoint];
  if (!cfg || !doc) return false;
  if (doc.is_active === false) return true;
  return cfg.cancelled.includes(String(doc.status || "").trim());
}

// Resolve any chart account to a level-6 leaf: itself when already level
// 6, otherwise its level-6 descendant (preferring the …001 chain the
// seeds use, e.g. payment method صندوق -> 1210101 -> 1210101001).
export function level6Of(chart, accountId) {
  const byId = new Map((chart || []).map((a) => [Number(a.id), a]));
  const start = byId.get(Number(accountId));
  if (!start) return null;
  if (Number(start.level) === 6) return start;
  const children = new Map();
  for (const a of chart || []) {
    const k = Number(a.parent) || null;
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(a);
  }
  let frontier = [start];
  while (frontier.length) {
    const next = [];
    for (const node of frontier)
      for (const child of children.get(Number(node.id)) || []) {
        if (Number(child.level) === 6) next.push(child);
        else next.push(child);
      }
    const leaves = next.filter((a) => Number(a.level) === 6)
      .sort((a, b) => String(a.code).localeCompare(String(b.code), "en",
        { numeric: true }));
    if (leaves.length) return leaves[0];
    frontier = next;
  }
  return null;
}

const byCode = (chart, code) =>
  (chart || []).find((a) => String(a.code) === String(code)) || null;

function requireLeaf(chart, account, what) {
  if (!account || Number(account.level) !== 6)
    throw new Error(
      `تعذر إنشاء القيد التلقائي: حساب ${what} غير موجود في المستوى السادس من شجرة الحسابات — أعد تشغيل schema.sql على قاعدة البيانات أو أضف الحساب من شاشة الشجرة ثم أعد الحفظ`);
  return account;
}

// The account that receives the paid amount: the document's payment
// method GL account (resolved to level 6), the radiology wallet account,
// else the seeded wallet/cash leaf by payment type.
function paymentAccount(endpoint, doc, refs) {
  const chart = refs.chart || [];
  if (doc.wallet_account) {
    const leaf = level6Of(chart, doc.wallet_account);
    if (leaf) return leaf;
  }
  const method = (refs.paymentMethods || [])
    .find((m) => Number(m.id) === Number(doc.payment_method));
  if (method?.account) {
    const leaf = level6Of(chart, method.account);
    if (leaf) return leaf;
  }
  if (doc.payment_type === "محفظة" || method?.method_type === "محفظة")
    return requireLeaf(chart, byCode(chart, AUTO_ACCOUNT_CODES.wallet),
      "المحفظة الإلكترونية");
  if (method?.method_type === "بنك")
    return requireLeaf(chart, byCode(chart, AUTO_ACCOUNT_CODES.bank), "البنك");
  return requireLeaf(chart, byCode(chart, AUTO_ACCOUNT_CODES.cash), "الصندوق");
}

function partyAccount(refs, rows, id, fallbackCode, what, strict = false) {
  const chart = refs.chart || [];
  const party = (rows || []).find((r) => Number(r.id) === Number(id));
  if (party?.account) {
    const leaf = level6Of(chart, party.account);
    if (leaf) return leaf;
  }
  // Insurance share must land on the company's own GL account; a generic
  // receivable would hide a broken company setup, so refuse instead.
  if (strict && id)
    throw new Error(
      `تعذر إنشاء القيد التلقائي: شركة التأمين المختارة بلا حساب أستاذ عام من المستوى السادس — اربطها بحساب من شاشة شركات التأمين ثم أعد الحفظ`);
  return requireLeaf(chart, byCode(chart, fallbackCode), what);
}

// Build the posting plan for one document. Returns
// { action: "upsert", entry, lines, totals } or { action: "remove" }
// for cancelled/returned/inactive/zero documents. Throws an Arabic
// Error when a required level-6 account is missing, so the caller can
// refuse the document save before anything is written.
export function planAutoJournal(endpoint, doc, refs = {}) {
  const cfg = AUTO_JOURNAL_DOCS[endpoint];
  if (!cfg) return null;
  const net = docNet(endpoint, doc);
  // Workflow orders post only after payment confirmation (pharmacy also
  // only once dispensed), so pending routing never inflates revenue/GL.
  if (isCancelledDoc(endpoint, doc) || !(net > 0) ||
      (cfg.pending || []).includes(String(doc.status || "").trim()) ||
      (endpoint !== "purchase-invoices" &&
       doc.payment_confirmed === false &&
       ["بانتظار تأكيد الدفع", "حجز", "تحت الطلب", "جاهزة للصرف"]
         .includes(String(doc.status || "").trim())))
    return { action: "remove", net };
  const chart = refs.chart || [];
  const paid = Math.min(net, Math.max(0, round2(doc.paid_amount)));
  const lines = [];
  const add = (account, debit, credit, note) => {
    debit = round2(debit); credit = round2(credit);
    if (!(debit > 0) && !(credit > 0)) return;
    const existing = lines.find((l) => Number(l.account) === Number(account.id) &&
      (debit > 0) === (l.debit > 0));
    if (existing) {
      existing.debit = round2(existing.debit + debit);
      existing.credit = round2(existing.credit + credit);
      if (note && !existing.note.includes(note))
        existing.note = `${existing.note} + ${note}`;
    } else {
      lines.push({ account: account.id, accountCode: account.code,
        debit, credit, note });
    }
  };

  let insuranceShare = 0, patientShare = net, receivable = 0;
  if (endpoint === "purchase-invoices") {
    // Dr inventory (net) / Cr cash-or-bank (paid) / Cr supplier (rest).
    const inventory = requireLeaf(chart,
      byCode(chart, AUTO_ACCOUNT_CODES.inventory), "المخزون");
    add(inventory, net, 0, "مخزون — فاتورة شراء");
    if (paid > 0) add(paymentAccount(endpoint, doc, refs), 0, paid,
      "مدفوع للمورد");
    receivable = round2(net - paid);
    if (receivable > 0)
      add(partyAccount(refs, refs.suppliers, doc.supplier,
        AUTO_ACCOUNT_CODES.supplierPayable, "ذمم الموردين"),
        0, receivable, "مستحق للمورد (آجل)");
  } else {
    // Dr cash (paid) / Dr insurance company (its %) / Dr patient-or-
    // customer receivable (unpaid patient share) / Cr department revenue.
    const revenue = requireLeaf(chart, byCode(chart, cfg.revenueCode),
      cfg.revenueLabel);
    const rate = doc.payment_type === "تأمين"
      ? Math.min(100, Math.max(0, num(doc.insurance_pay_rate))) : 0;
    insuranceShare = round2(net * rate / 100);
    patientShare = round2(net - insuranceShare);
    // paid_amount is what the patient actually handed over. If it covers
    // more than the patient share, the insurance due shrinks instead of
    // double-counting; if less, the rest stays a patient receivable.
    const insuranceDue = Math.min(insuranceShare, round2(net - paid));
    receivable = round2(net - paid - insuranceDue);
    if (paid > 0) add(paymentAccount(endpoint, doc, refs), paid, 0,
      rate > 0 ? "حصة المريض المدفوعة" : "مدفوع");
    if (insuranceDue > 0)
      add(partyAccount(refs, refs.insuranceCompanies, doc.insurance_company,
        AUTO_ACCOUNT_CODES.receivable, "شركة التأمين", true),
        insuranceDue, 0, `حصة التأمين ${rate}%`);
    if (receivable > 0)
      add(partyAccount(refs, refs.customers, doc.customer,
        AUTO_ACCOUNT_CODES.receivable, "ذمم المرضى والعملاء"),
        receivable, 0, "متبقي على المريض/العميل (آجل)");
    add(revenue, 0, net, cfg.revenueLabel);
    insuranceShare = insuranceDue;
  }

  const debit = round2(lines.reduce((t, l) => t + l.debit, 0));
  const credit = round2(lines.reduce((t, l) => t + l.credit, 0));
  if (Math.abs(debit - credit) > 0.005 || !(debit > 0))
    throw new Error(
      `تعذر إنشاء القيد التلقائي: القيد غير متوازن (مدين ${debit} / دائن ${credit})`);

  const currencies = refs.currencies || [];
  const currency = doc.currency ||
    currencies.find((c) => c.code === "YER")?.id || currencies[0]?.id || null;
  const label = doc.code || `#${doc.id ?? ""}`;
  return {
    action: "upsert",
    entry: {
      entry_date: String(doc[cfg.dateField] || "").slice(0, 10) ||
        new Date().toISOString().slice(0, 10),
      description: `قيد تلقائي — ${cfg.sourceType} ${label} [مصدر ${endpoint}#${doc.id}]`,
      source_type: cfg.sourceType,
      source_id: doc.id,
      currency,
      is_posted: true,
      is_active: true,
    },
    lines,
    totals: { net, paid, insuranceShare, patientShare, receivable,
      debit, credit },
  };
}

export const isLinkedEntry = (entry, endpoint, docId) => {
  const cfg = AUTO_JOURNAL_DOCS[endpoint];
  if (!entry || !cfg) return false;
  if (entry.source_type === cfg.sourceType &&
      Number(entry.source_id) === Number(docId)) return true;
  const m = String(entry.description || "")
    .match(/\[مصدر\s+([a-z-]+)#(\d+)\]/);
  return Boolean(m && m[1] === endpoint && Number(m[2]) === Number(docId));
};

const nextJournalCode = (entries) => {
  let max = 0;
  for (const e of entries || []) {
    const m = String(e.code || "").match(/(\d+)\s*$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `JE-${String(max + 1).padStart(4, "0")}`;
};

// Create/update/remove the ONE linked entry for a document through the
// caller's API callbacks:
//   api.list(endpoint) -> rows
//   api.create(endpoint, body) -> saved row
//   api.update(endpoint, id, body) -> saved row
//   api.remove(endpoint, id)
// Existing duplicates for the same document are collapsed into the
// oldest entry (the rest are deleted) so the GL never double-counts.
export async function syncAutoJournal(api, endpoint, doc, refs = {}) {
  const plan = planAutoJournal(endpoint, doc, refs);
  if (!plan) return null;
  const entries = await api.list("journal-entries");
  const linked = entries
    .filter((e) => isLinkedEntry(e, endpoint, doc.id))
    .sort((a, b) => Number(a.id) - Number(b.id));

  const deleteEntry = async (entry) => {
    const allLines = await api.list("journal-lines");
    for (const line of allLines.filter(
      (l) => Number(l.entry) === Number(entry.id)))
      await api.remove("journal-lines", line.id);
    await api.remove("journal-entries", entry.id);
  };

  if (plan.action === "remove") {
    for (const entry of linked) await deleteEntry(entry);
    return { action: "removed", removed: linked.length, plan };
  }

  let entry = linked[0] || null;
  for (const extra of linked.slice(1)) await deleteEntry(extra);
  if (entry) {
    entry = await api.update("journal-entries", entry.id, {
      ...plan.entry, code: entry.code, reference: entry.reference || entry.code,
    }) || entry;
  } else {
    const code = nextJournalCode(entries);
    entry = await api.create("journal-entries",
      { ...plan.entry, code, reference: code });
  }

  const allLines = await api.list("journal-lines");
  for (const line of allLines.filter(
    (l) => Number(l.entry) === Number(entry.id)))
    await api.remove("journal-lines", line.id);
  const savedLines = [];
  for (const line of plan.lines)
    savedLines.push(await api.create("journal-lines", {
      entry: entry.id, account: line.account,
      debit: line.debit, credit: line.credit, note: line.note || "",
    }));
  return { action: linked.length ? "updated" : "created",
    entry, lines: savedLines, plan };
}

// Remove every linked entry (document delete path). Returns how many.
export async function removeAutoJournal(api, endpoint, docId) {
  if (!AUTO_JOURNAL_DOCS[endpoint]) return 0;
  const entries = await api.list("journal-entries");
  const linked = entries.filter((e) => isLinkedEntry(e, endpoint, docId));
  for (const entry of linked) {
    const allLines = await api.list("journal-lines");
    for (const line of allLines.filter(
      (l) => Number(l.entry) === Number(entry.id)))
      await api.remove("journal-lines", line.id);
    await api.remove("journal-entries", entry.id);
  }
  return linked.length;
}
