import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ENTITIES, GROUPS } from "./entities.js";
import { CHART_SEED } from "./seedData.js";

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
    { id: 1, code: "1", name: "صندوق", method_type: "صندوق", account: byCode("1210101"), user: null, is_active: true },
    { id: 2, code: "2", name: "جوالي", method_type: "محفظة", account: null, user: null, is_active: true },
    { id: 3, code: "3", name: "بنك الكريمي", method_type: "بنك", account: byCode("122"), user: null, is_active: true }];
  db["users"] = [{ id: 1, username: "admin", first_name: "مدير", last_name: "النظام", email: "", is_staff: true, is_active: true }];
  // أرصدة افتتاحية نموذجية متوازنة لكل عملة — قابلة للتعديل من الشاشة.
  const bal = (id, code, currency, debit, credit) => ({ id, account: byCode(code),
    fiscal_year: 1, currency, debit, credit, note: "رصيد افتتاحي نموذجي — عدّله من هنا" });
  db["account-balances"] = [
    bal(1,"1210101001",1,5000000,0), bal(2,"1220101001",1,15000000,0), bal(3,"2110101001",1,0,20000000),
    bal(4,"1210101001",2,20000,0), bal(5,"1220101001",2,80000,0), bal(6,"2110101001",2,0,100000),
    bal(7,"1210101001",3,5000,0), bal(8,"1220101001",3,20000,0), bal(9,"2110101001",3,0,25000)];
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
  .replace(/[ً-ٰٟ]/g, "").replace(/[إأآ]/g, "ا")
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
  const num = (k) => Number(row[k] || 0);
  for (const [name, label, type] of ENTITIES[endpoint].fields) {
    if (type === "number" && row[name] !== "" && row[name] != null) {
      if (!Number.isFinite(Number(row[name]))) throw new Error(`${label}: أدخل رقمًا صحيحًا`);
      if (Number(row[name]) < 0) throw new Error(`${label}: لا يقبل قيمة سالبة`);
      if (/(rate|percent)/.test(name) && Number(row[name]) > 100)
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
    row.barcode = nextSeq(db[endpoint], "barcode", "BC");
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
  if (endpoint === "radiology-requests")
    row.remaining_amount = Math.max(0, num("price") - num("paid_amount"));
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
    db[endpoint].push(row); saveDb(db); return enrich(db, endpoint, row);
  }
  const idx = db[endpoint].findIndex((r) => r.id === id);
  if (idx < 0) throw new Error("السجل غير موجود");
  if (method === "PATCH") {
    db[endpoint][idx] = localPrepare(db, endpoint, { ...db[endpoint][idx], ...body, id });
    saveDb(db); return enrich(db, endpoint, db[endpoint][idx]);
  }
  if (method === "DELETE") {
    for (const [ep, ent] of Object.entries(ENTITIES))
      for (const [name, , type, extra] of ent.fields)
        if (type === "relation" && extra === endpoint && (db[ep] || []).some((r) => r[name] === id))
          throw new Error("لا يمكن الحذف: السجل مرتبط بسجلات أخرى");
    db[endpoint].splice(idx, 1); saveDb(db); return {};
  }
  throw new Error("عملية غير مدعومة");
}

// ---- Supabase REST (PostgREST) data layer ----
// Table names are the endpoints with '-' -> '_' (see supabase/schema.sql);
// column names match the Django/API/frontend field names exactly.
const tableOf = (endpoint) => endpoint.replaceAll("-", "_");
class SupabaseUnavailable extends Error {}
async function sbFetch(table, query = "", options = {}) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
      ...options,
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
    });
  } catch {
    throw new SupabaseUnavailable("supabase unreachable");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Missing schema / bad key / RLS block: fall back to local mode so the
    // system keeps working until schema.sql is run and env vars are set.
    if ([401, 403, 404].includes(res.status) ||
        ["PGRST205", "PGRST202", "42P01", "42501"].includes(data?.code)) {
      throw new SupabaseUnavailable(data?.message || `supabase ${res.status}`);
    }
    if (data?.code === "23503") {
      throw new Error("لا يمكن الحذف أو الحفظ: السجل مرتبط بسجلات أخرى أو العلاقة غير موجودة");
    }
    if (data?.code === "23505") throw new Error("قيمة مكررة: الرمز أو الحساب مستخدم في سجل آخر");
    if (data?.code === "23502") throw new Error("املأ الحقول الإلزامية قبل الحفظ");
    if (data?.code === "23514") throw new Error("قيمة غير مقبولة: تحقق من النسب والمبالغ والمدين/الدائن");
    if (["22P02", "22007", "22008"].includes(data?.code))
      throw new Error("صيغة غير صحيحة: تحقق من الأرقام والتواريخ والوقت");
    throw new Error(data?.message || data?.hint || `خطأ ${res.status}`);
  }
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
  return Number((res.headers.get("content-range") || "/0").split("/")[1]) || 0;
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
  if (method === "POST") {
    const { data } = await sbFetch(table, `?select=${selectCols(endpoint)}`, {
      method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify(body) });
    const saved=(await sbEnrich(endpoint, data || []))[0] || {};
    if(rowsCache.has(endpoint)) rowsCache.set(endpoint,[saved,...rowsCache.get(endpoint)]);
    if(optionsCache.has(endpoint)) optionsCache.set(endpoint,[saved,...optionsCache.get(endpoint)]);
    return saved;
  }
  if (method === "PATCH") {
    const { data } = await sbFetch(table,
      `?id=eq.${id}&select=${selectCols(endpoint)}`, {
        method: "PATCH", headers: { Prefer: "return=representation" },
        body: JSON.stringify(body) });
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
  if (localMode) return localRequest(path, options);
  if (supabaseConfigured) {
    try {
      return await supabaseRequest(path, options);
    } catch (e) {
      if (e instanceof SupabaseUnavailable) {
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
  "pharmacy-invoice-items":"🛍️",
};
const GROUP_ICONS = {"المحاسبة والأستاذ العام":"📚","العملاء والتأمين":"🛡️","المخزون والمشتريات":"📦","المستخدمون والصلاحيات":"🔐","العيادة والاستقبال":"🏥","الأشعة":"🩻","المختبر":"🔬","الصيدلية":"💊"};
const iconOf = (endpoint) => ICONS[endpoint] || "✚";

const optionsCache = new Map(), optionsInflight = new Map();
const pageCache = new Map(); let dashCache = null;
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

const Field = memo(function Field({ field, value, onChange, endpoint, editing }) {
  const [name, label, type, extra] = field;
  let options = useOptions(type === "relation" ? extra : null);
  if (extra === "chart-accounts") options = sortChart(options);
  if ((endpoint === "account-balances" || endpoint === "journal-lines") && name === "account")
    options = options.filter((o) => Number(o.level) === 6);
  if (endpoint === "chart-accounts" && name === "parent")
    options = options.filter((o) => Number(o.level) < 6 && o.id !== editing?.id &&
      !(editing?.code && String(o.code).startsWith(String(editing.code))));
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
          <option value="">اختر…</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>{labelOf(o)}</option>))}
        </select>
      ) : (
        <input type={type === "number" ? "number" : type === "date" ? "date"
                     : name === "booking_time" ? "time"
                     : name === "password" ? "password" : "text"}
               min={type === "number" ? "0" : undefined}
               max={type === "number" && /(rate|percent)/.test(name) ? "100" : undefined}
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
  "radiology-requests":["request_date","patient","service"],
  "radiology-results":["request","result","result_date"],
  "lab-groups":["name_ar"],"lab-tests":["name_ar"],
  "lab-requests":["request_date","patient"],
  "lab-request-items":["request","test"],
  "lab-results":["request","test","result_date"],
  "medicine-groups":["name_ar"],"medicine-categories":["name_ar"],
  medicines:["name_ar"],"pharmacy-invoices":["invoice_date"],
  "pharmacy-invoice-items":["invoice","medicine"],
};
function EntityPage({ entity, notify, onBack }) {
  const [allRows, setAllRows] = useState(() => pageCache.get(entity.endpoint) || []);
  const [loading, setLoading] = useState(() => !pageCache.has(entity.endpoint));
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [visible, setVisible] = useState(100);
  const [editing, setEditing] = useState(null); // null | {} | row
  const [form, setForm] = useState({});
  const [error, setError] = useState("");
  const columns = useMemo(() => entity.fields.slice(0, 6), [entity]);

  // Load the entity once; searching is instant client-side filtering over a
  // precomputed normalized index (zero requests per keystroke).
  useEffect(() => {
    let live = true;
    request(`/${entity.endpoint}/?page_size=500`)
      .then((data) => { if (live) { const r=listOf(data); pageCache.set(entity.endpoint,r); setAllRows(r); setError(""); setLoading(false); } })
      .catch((e) => live && (setLoading(false), setError(`تعذر الاتصال بالخادم: ${e.message}`)));
    return () => { live = false; };
  }, [entity]);
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search); setVisible(100); }, 200);
    return () => clearTimeout(t);
  }, [search]);
  const indexed = useMemo(
    () => allRows.map((row) => ({ row, q: norm(JSON.stringify(row)) })), [allRows]);
  const rows = useMemo(() => {
    const nq = norm(debounced);
    const base = nq ? indexed.filter((x) => x.q.includes(nq)).map((x) => x.row) : allRows;
    return orderedRows(entity.endpoint, base);
  }, [indexed, allRows, debounced]);

  const openForm = (row) => {
    setEditing(row || {});
    const initial = {};
    for (const [name, , type] of entity.fields) {
      initial[name] = row ? row[name] ?? (type === "checkbox" ? false : "")
                          : type === "checkbox" ? name === "is_active" : "";
    }
    setForm(initial);
  };
  const onFieldChange = useCallback(
    (name, value) => setForm((f) => ({ ...f, [name]: value })), []);

  // Optimistic save/delete: UI updates instantly, exactly one request is
  // sent, no refetch of the list or relation tables afterwards.
  const save = async (e) => {
    e.preventDefault();
    const missing = (REQUIRED[entity.endpoint] || [])
      .filter((name) => form[name] === "" || form[name] == null)
      .map((name) => entity.fields.find(([n]) => n === name)?.[1] || name);
    if (missing.length) { setError(`املأ الحقول الإلزامية: ${missing.join("، ")}`); return; }
    const body = { ...form };
    for (const [name, , type] of entity.fields) {
      if (body[name] === "") body[name] = type === "number" ? "0" : null;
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
        body.barcode = nextSeq(allRows, "barcode", "BC");
      if (entity.endpoint === "purchase-invoices") body.invoice_no = body.code;
      if (entity.endpoint === "journal-entries") body.reference = body.code;
      if (entity.endpoint === "permissions") body.program_name = body.code.toLowerCase().replaceAll("-", "_");
      if (entity.endpoint === "bookings")
        body.entry_number = allRows.filter((r) => r.booking_date === body.booking_date).length + 1;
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
    if (entity.endpoint === "bookings") body.net_amount = Math.max(0, Number(body.amount||0) - Number(body.discount||0));
    if (["lab-requests","pharmacy-invoices"].includes(entity.endpoint))
      body.net_amount = Math.max(0, Number(body.total_amount||0) - Number(body.discount||0));
    if (entity.endpoint === "radiology-requests")
      body.remaining_amount = Math.max(0, Number(body.price||0) - Number(body.paid_amount||0));
    delete body.user_number;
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
    setEditing(null);
    setError("");
    notify(isEdit ? "تم حفظ التعديل" : "تمت الإضافة");
    try {
      const saved = isEdit
        ? await request(`/${entity.endpoint}/${editing.id}/`,
                        { method: "PATCH", body: JSON.stringify(body) })
        : await request(`/${entity.endpoint}/`,
                        { method: "POST", body: JSON.stringify(body) });
      setAllRows((rs) => { const n=rs.map((r) =>
        r.id === tempId ? { ...optimistic, ...saved } : r);
        pageCache.set(entity.endpoint,n); return n; });
    } catch (err) {
      setAllRows(prevRows); pageCache.set(entity.endpoint,prevRows);
      setEditing(prevEditing);
      setError(err.message);
    }
  };

  const remove = async (row) => {
    if (!confirm(`حذف «${labelOf(row)}» نهائيًا؟`)) return;
    const prevRows = allRows;
    setAllRows((rs) => { const n=rs.filter((r) => r.id !== row.id);
      pageCache.set(entity.endpoint,n); return n; });
    notify("تم الحذف");
    try {
      await request(`/${entity.endpoint}/${row.id}/`, { method: "DELETE" });
    } catch (err) {
      setAllRows(prevRows); pageCache.set(entity.endpoint,prevRows);
      setError(err.message);
    }
  };

  const cell = (row, [name, , type]) => {
    if (type === "relation") return row[`${name}_label`] || "—";
    const value = row[name];
    if (typeof value === "boolean") return value ? "نشط" : "غير نشط";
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
      {error && <div className="alert">{error}</div>}
      <input className="search" placeholder="ابحث بالرمز أو الاسم…"
             value={search} onChange={(e) => setSearch(e.target.value)} />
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
                  <td key={field[0]} style={entity.endpoint === "chart-accounts" && field[0] === "name" ? {paddingInlineStart: `${8 + (Number(row.level||1)-1)*18}px`} : undefined}>{["is_active","is_posted"].includes(field[0]) ? <span className={`badge ${row[field[0]] ? "on" : "off"}`}><i/>{cell(row, field)}</span> : String(cell(row, field))}</td>))}
                <td className="actions">
                  <button onClick={() => openForm(row)}>✏️ تعديل</button>
                  <button className="danger" onClick={() => remove(row)}>
                    🗑️ حذف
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
      {editing && createPortal(
        <div className="overlay" onClick={(e) => e.target === e.currentTarget && setEditing(null)}>
          <form className="modal card" onSubmit={save}>
            <div className="modal-head">
              <h2>{iconOf(entity.endpoint)} {editing.id ? `تعديل — ${entity.title}` : `إضافة — ${entity.title}`}</h2>
              <button type="button" className="back-btn" onClick={() => setEditing(null)} aria-label="رجوع لقائمة السجلات">
                <span aria-hidden="true">→</span> رجوع
              </button>
            </div>
            <div className="form-grid">
              {entity.fields.map((field) => (
                <Field key={field[0]} field={field} value={form[field[0]]}
                       onChange={onFieldChange} endpoint={entity.endpoint} editing={editing} />
              ))}
            </div>
            <div className="modal-actions">
              <button type="submit" className="primary">حفظ</button>
              <button type="button" className="back-btn" onClick={() => setEditing(null)}><span aria-hidden="true">→</span> رجوع</button>
            </div>
          </form>
        </div>, document.querySelector(".layout") || document.body)}
    </section>
  );
}

function Dashboard({ go }) {
  const [data, setData] = useState(dashCache);
  const [error, setError] = useState("");
  useEffect(() => {
    request("/dashboard/").then(d=>{dashCache=d;setData(d);prefetchIdle();})
      .catch((e) => setError(`تعذر الاتصال بالخادم: ${e.message}`));
  }, []);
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
      {error && <div className="alert">{error}</div>}
      <div className="stats">
        {cards.map(([endpoint, label, value]) => (
          <button key={endpoint} className="card stat" onClick={() => go(endpoint)}>
            <span>{label}</span>
            <strong>{value ?? "…"}</strong>
          </button>
        ))}
      </div>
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
}

export default function App() {
  const initialPage = () => {
    const hash = window.location.hash.replace(/^#\/?/, "");
    return hash === "dashboard" || ENTITIES[hash] ? hash : "dashboard";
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
  const goPage=(x)=>{
    if (x === page) { setMenu(false); return; }
    historyDepth.current += 1;
    window.history.pushState({ mcPage: x, mcDepth: historyDepth.current }, "", `#${x}`);
    showPage(x);
  };
  const goBack=()=>{
    if (menu) { setMenu(false); return; }
    if (historyDepth.current > 0) { window.history.back(); return; }
    if (page !== "dashboard") goPage("dashboard");
  };
  useEffect(() => {
    window.history.replaceState({ mcPage: page, mcDepth: 0 }, "", `#${page}`);
    const onPopState = (event) => {
      const target = event.state?.mcPage;
      historyDepth.current = Number(event.state?.mcDepth) || 0;
      showPage(target === "dashboard" || ENTITIES[target] ? target : "dashboard");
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
          <button type="button" className="back-btn header-back" onClick={goBack}
                  aria-label="رجوع للشاشة السابقة" title="رجوع">
            <span aria-hidden="true">→</span> رجوع
          </button>
          <button className="theme-btn" onClick={() => { const v=!dark; setDark(v); localStorage.setItem("mc-theme", v?"dark":"light"); }}>
            {dark ? "☀️ نهاري" : "🌙 ليلي"}
          </button>
        </header>
        <div key={page} className="page-enter">
          {page === "dashboard"
            ? <Dashboard go={goPage} />
            : <EntityPage entity={ENTITIES[page]} notify={notify} onBack={goBack} />}
        </div>
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
