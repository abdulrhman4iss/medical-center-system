// Payment-type dependent fields, shared by every operation form
// (booking / radiology / lab / pharmacy / purchase) and the patient form.
// نقدًا/محفظة → payment method only. آجل → customer/supplier only.
// تأمين → company + insured person (filtered by company) + card + rate.
export const PAYMENT_DOCS = ["bookings", "radiology-requests", "lab-requests",
  "pharmacy-invoices", "purchase-invoices"];
const INSURANCE_FIELDS = ["insurance_company", "insured_person",
  "insurance_card_number", "insurance_pay_rate"];

export function visibleField(endpoint, name, form = {}) {
  if (endpoint === "patients") {
    if (name === "customer") return form.patient_type === "عميل";
    if (["insured_person", "insurance_card_number"].includes(name))
      return form.patient_type === "تأمين";
    return true;
  }
  if (!PAYMENT_DOCS.includes(endpoint)) return true;
  const type = form.payment_type || "";
  if (INSURANCE_FIELDS.includes(name)) return type === "تأمين";
  if (name === "customer") return type === "آجل";
  if (name === "wallet_account") return type === "محفظة";
  if (name === "payment_method")
    // Cash/wallet/insurance always (insurance = how the patient share is
    // paid, same in booking/lab/radiology/pharmacy); credit only when a
    // partial amount is actually paid.
    return ["نقدًا", "محفظة", "تأمين"].includes(type) ||
      Number(form.paid_amount || 0) > 0;
  return true;
}

// Remove values that no longer belong to the chosen payment type, so a
// switched form never saves stale insurance/customer data.
export function cleanPaymentBody(endpoint, body) {
  const out = { ...body };
  if (endpoint === "patients") {
    if (out.patient_type !== "عميل") out.customer = null;
    if (out.patient_type !== "تأمين") {
      out.insured_person = null; out.insurance_card_number = "";
    }
    return out;
  }
  if (!PAYMENT_DOCS.includes(endpoint)) return out;
  if (out.payment_type !== "تأمين") {
    out.insurance_company = null; out.insured_person = null;
    out.insurance_card_number = ""; out.insurance_pay_rate = 0;
  }
  if (out.payment_type !== "آجل" && "customer" in out) out.customer = null;
  if (out.payment_type !== "محفظة" && "wallet_account" in out)
    out.wallet_account = null;
  if (!["نقدًا", "محفظة", "تأمين"].includes(out.payment_type) &&
      !(Number(out.paid_amount || 0) > 0) && "payment_method" in out)
    out.payment_method = null;
  return out;
}

export function validatePayment(endpoint, form = {}) {
  if (endpoint === "patients") {
    if (form.patient_type === "عميل" && !form.customer)
      return "اختر العميل لأن نوع المريض عميل";
    if (form.patient_type === "تأمين" && !form.insured_person)
      return "اختر المؤمّن عليه لأن نوع المريض تأمين";
    if (form.patient_type === "تأمين" &&
        !String(form.insurance_card_number || "").trim())
      return "اكتب رقم بطاقة التأمين";
    return "";
  }
  if (!PAYMENT_DOCS.includes(endpoint) || !form.payment_type) return "";
  if (form.payment_type === "تأمين") {
    if (!form.insurance_company) return "اختر شركة التأمين لأن نوع الدفع تأمين";
    if (!form.insured_person) return "اختر المؤمّن عليه لأن نوع الدفع تأمين";
    if (!String(form.insurance_card_number || "").trim())
      return "اكتب رقم بطاقة التأمين";
    if (!(Number(form.insurance_pay_rate || 0) > 0))
      return "اكتب نسبة تحمل التأمين أكبر من صفر";
  }
  if (Number(form.insurance_pay_rate || 0) > 0 &&
      form.payment_type !== "تأمين")
    return "نسبة تحمل التأمين تكون فقط عندما نوع الدفع تأمين";
  if (form.payment_type === "آجل" && endpoint !== "purchase-invoices" &&
      "customer" in form && !form.customer && !form.patient)
    return "الدفع الآجل يحتاج عميلًا أو مريضًا مسجلًا";
  if (["نقدًا", "محفظة"].includes(form.payment_type) && !form.payment_method)
    return form.payment_type === "محفظة"
      ? "اختر حساب المحفظة (طريقة الدفع)" : "اختر طريقة الدفع النقدية";
  if (["تأمين", "آجل"].includes(form.payment_type) &&
      Number(form.paid_amount || 0) > 0 && !form.payment_method)
    return form.payment_type === "تأمين"
      ? "اختر طريقة دفع حصة المريض (صندوق/محفظة/بنك)"
      : "اختر طريقة دفع المبلغ المدفوع جزئيًا";
  return "";
}

// Insured persons belong to a group, and the group belongs to a company:
// only that company's persons are offered.
export function filterInsuredPersons(persons, groups, companyId, keepId) {
  if (!companyId) return persons.filter((p) => p.id === Number(keepId));
  const groupIds = new Set((groups || [])
    .filter((g) => Number(g.company) === Number(companyId))
    .map((g) => g.id));
  return persons.filter((p) =>
    groupIds.has(Number(p.group)) || p.id === Number(keepId));
}

export function filterPaymentMethods(methods, paymentType, keepId) {
  const wanted = paymentType === "محفظة" ? ["محفظة"]
    : paymentType === "نقدًا" ? ["صندوق", "بنك"] : null;
  if (!wanted) return methods;
  const filtered = methods.filter((m) =>
    wanted.includes(m.method_type) || m.id === Number(keepId));
  return filtered.length ? filtered : methods;
}
