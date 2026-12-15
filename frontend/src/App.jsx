import { useCallback, useEffect, useMemo, useState } from "react";
import { ENTITIES, GROUPS } from "./entities.js";

const API = import.meta.env.VITE_API_URL || "http://localhost:8000/api";

async function request(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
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
const labelOf = (row) =>
  row.code && (row.name_ar || row.name)
    ? `${row.code} - ${row.name_ar || row.name}`
    : row.username || row.name_ar || row.name || row.code || `#${row.id}`;

function useOptions(endpoint) {
  const [options, setOptions] = useState([]);
  useEffect(() => {
    if (!endpoint) return;
    request(`/${endpoint}/?page_size=500`)
      .then((data) => setOptions(listOf(data)))
      .catch(() => setOptions([]));
  }, [endpoint]);
  return options;
}

function Field({ field, value, onChange }) {
  const [name, label, type, extra] = field;
  const options = useOptions(type === "relation" ? extra : null);
  if (type === "checkbox") {
    return (
      <label className="check">
        <input type="checkbox" checked={!!value}
               onChange={(e) => onChange(name, e.target.checked)} />
        {label}
      </label>
    );
  }
  return (
    <label className="field">
      <span className="stat-ic">◆</span><span>{label}</span>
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
                     : name === "password" ? "password" : "text"}
               step={type === "number" ? "0.01" : undefined}
               value={value ?? ""}
               onChange={(e) => onChange(name, e.target.value)} />
      )}
    </label>
  );
}

function EntityPage({ entity, notify }) {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null); // null | {} | row
  const [form, setForm] = useState({});
  const [error, setError] = useState("");
  const columns = useMemo(() => entity.fields.slice(0, 6), [entity]);

  const load = useCallback(async () => {
    try {
      const data = await request(
        `/${entity.endpoint}/?page_size=500&search=${encodeURIComponent(search)}`);
      setRows(listOf(data));
      setError("");
    } catch (e) {
      setError(`تعذر الاتصال بالخادم: ${e.message}`);
    }
  }, [entity, search]);

  useEffect(() => { load(); }, [load]);

  const openForm = (row) => {
    setEditing(row || {});
    const initial = {};
    for (const [name, , type] of entity.fields) {
      initial[name] = row ? row[name] ?? (type === "checkbox" ? false : "")
                          : type === "checkbox" ? name === "is_active" : "";
    }
    setForm(initial);
  };

  const save = async (e) => {
    e.preventDefault();
    const body = { ...form };
    for (const [name, , type] of entity.fields) {
      if (body[name] === "") body[name] = type === "number" ? "0" : null;
      if (name === "code" && !body[name]) delete body[name];
      if (name === "password" && !body[name]) delete body[name];
    }
    try {
      if (editing.id) {
        await request(`/${entity.endpoint}/${editing.id}/`,
                      { method: "PATCH", body: JSON.stringify(body) });
        notify("تم حفظ التعديل");
      } else {
        await request(`/${entity.endpoint}/`,
                      { method: "POST", body: JSON.stringify(body) });
        notify("تمت الإضافة");
      }
      setEditing(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (row) => {
    if (!confirm(`حذف «${labelOf(row)}» نهائيًا؟`)) return;
    try {
      await request(`/${entity.endpoint}/${row.id}/`, { method: "DELETE" });
      notify("تم الحذف");
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const cell = (row, [name, , type]) => {
    if (type === "relation") return row[`${name}_label`] || "—";
    const value = row[name];
    if (typeof value === "boolean") return value ? "نشط" : "غير نشط";
    return value ?? "—";
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h1>{entity.title}</h1>
          <p>{rows.length} سجل</p>
        </div>
        <button className="primary" onClick={() => openForm(null)}>
          ＋ إضافة
        </button>
      </div>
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
            {rows.map((row) => (
              <tr key={row.id}>
                {columns.map((field) => (
                  <td key={field[0]}>{["is_active","is_posted"].includes(field[0]) ? <span className={`badge ${row[field[0]] ? "on" : "off"}`}><i/>{cell(row, field)}</span> : String(cell(row, field))}</td>))}
                <td className="actions">
                  <button onClick={() => openForm(row)}>تعديل</button>
                  <button className="danger" onClick={() => remove(row)}>
                    حذف
                  </button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={columns.length + 1} className="empty">
                لا توجد سجلات بعد — اضغط «إضافة» للبدء
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {editing && (
        <div className="overlay" onClick={(e) => e.target === e.currentTarget && setEditing(null)}>
          <form className="modal card" onSubmit={save}>
            <h2>{editing.id ? `تعديل — ${entity.title}` : `إضافة — ${entity.title}`}</h2>
            <div className="form-grid">
              {entity.fields.map((field) => (
                <Field key={field[0]} field={field} value={form[field[0]]}
                       onChange={(name, value) =>
                         setForm((f) => ({ ...f, [name]: value }))} />
              ))}
            </div>
            <div className="modal-actions">
              <button type="submit" className="primary">حفظ</button>
              <button type="button" onClick={() => setEditing(null)}>إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

function Dashboard({ go }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    request("/dashboard/").then(setData)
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
            <span className="stat-ic">◆</span><span>{label}</span>
            <strong>{value ?? "…"}</strong>
          </button>
        ))}
      </div>
      <div className="card balance-summary">
        <h2>ملخص أرصدة الأستاذ العام</h2>
        <p>إجمالي المدين: <b>{data?.balances_total_debit ?? "…"}</b></p>
        <p>إجمالي الدائن: <b>{data?.balances_total_credit ?? "…"}</b></p>
        <p>مستويات الدليل المحاسبي: <b>{data?.chart_levels ?? "…"}</b></p>
      </div>
    </section>
  );
}

export default function App() {
  const [page, setPage] = useState("dashboard");
  const [dark, setDark] = useState(() => localStorage.getItem("mc-theme")==="dark");
  const [menu, setMenu] = useState(false);
  const goPage=(x)=>{setPage(x);setMenu(false);};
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
          لوحة التحكم
        </button>
        {GROUPS.map(([group, items]) => (
          <div key={group}>
            <p className="group-title">{group}</p>
            {items.map(([endpoint, title]) => (
              <button key={endpoint}
                      className={page === endpoint ? "nav active" : "nav"}
                      onClick={() => goPage(endpoint)}>
                {title}
              </button>
            ))}
          </div>
        ))}
        <footer>© issa</footer>
      </aside>
      <main>
        <header>
          <button className="burger" aria-label="القائمة" onClick={() => setMenu(!menu)}>☰</button>
          <span className="crumbs">المحاسبة • العيادة • الأشعة • المختبر • الصيدلية • الاستقبال</span>
          <button className="theme-btn" onClick={() => { const v=!dark; setDark(v); localStorage.setItem("mc-theme", v?"dark":"light"); }}>
            {dark ? "☀️ نهاري" : "🌙 ليلي"}
          </button>
        </header>
        {page === "dashboard"
          ? <Dashboard go={goPage} />
          : <EntityPage key={page} entity={ENTITIES[page]} notify={notify} />}
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
