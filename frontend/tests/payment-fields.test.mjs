import assert from "node:assert";
import { visibleField, cleanPaymentBody, validatePayment,
  filterInsuredPersons, filterPaymentMethods } from "../src/paymentFields.js";

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
// cash: method only, no insurance/customer
ok(visibleField("bookings", "payment_method", { payment_type: "نقدًا" }));
ok(!visibleField("bookings", "insurance_company", { payment_type: "نقدًا" }));
ok(!visibleField("bookings", "customer", { payment_type: "نقدًا" }));
ok(!visibleField("lab-requests", "insurance_card_number", { payment_type: "محفظة" }));
// credit: customer, method only when partially paid
ok(visibleField("pharmacy-invoices", "customer", { payment_type: "آجل" }));
ok(!visibleField("pharmacy-invoices", "payment_method", { payment_type: "آجل", paid_amount: 0 }));
ok(visibleField("pharmacy-invoices", "payment_method", { payment_type: "آجل", paid_amount: 100 }));
ok(!visibleField("purchase-invoices", "insurance_company", { payment_type: "آجل" }));
// insurance: company+person+card+rate, no customer
for (const f of ["insurance_company", "insured_person", "insurance_card_number", "insurance_pay_rate"])
  ok(visibleField("radiology-requests", f, { payment_type: "تأمين" }), f);
ok(!visibleField("radiology-requests", "customer", { payment_type: "تأمين" }));
// insurance: payment method (patient share) visible in EVERY document,
// booking included, even before paid_amount is typed
for (const ep of ["bookings", "lab-requests", "pharmacy-invoices",
                  "radiology-requests"])
  ok(visibleField(ep, "payment_method",
    { payment_type: "تأمين", paid_amount: 0 }), ep);
ok(cleanPaymentBody("bookings", { payment_type: "تأمين", payment_method: 2,
  paid_amount: 0 }).payment_method === 2);
ok(validatePayment("bookings", { payment_type: "تأمين", insurance_company: 1,
  insured_person: 2, insurance_card_number: "C1", insurance_pay_rate: 80,
  paid_amount: 1000 }).includes("حصة المريض"));
ok(validatePayment("bookings", { payment_type: "تأمين", insurance_company: 1,
  insured_person: 2, insurance_card_number: "C1", insurance_pay_rate: 80,
  paid_amount: 1000, payment_method: 2 }) === "");
ok(visibleField("radiology-requests", "wallet_account", { payment_type: "محفظة" }));
ok(!visibleField("radiology-requests", "wallet_account", { payment_type: "نقدًا" }));
// patient form
ok(visibleField("patients", "insured_person", { patient_type: "تأمين" }));
ok(!visibleField("patients", "customer", { patient_type: "تأمين" }));
ok(visibleField("patients", "customer", { patient_type: "عميل" }));
// cleaning stale values on switch
const cleaned = cleanPaymentBody("bookings", { payment_type: "نقدًا",
  insurance_company: 1, insured_person: 2, insurance_card_number: "C1",
  insurance_pay_rate: 80, customer: 3, payment_method: 1 });
ok(cleaned.insurance_company === null && cleaned.insured_person === null &&
   cleaned.insurance_card_number === "" && cleaned.insurance_pay_rate === 0 &&
   cleaned.customer === null && cleaned.payment_method === 1);
const cleaned2 = cleanPaymentBody("lab-requests", { payment_type: "آجل",
  customer: 3, payment_method: 1, paid_amount: 0 });
ok(cleaned2.customer === 3 && cleaned2.payment_method === null);
// validation
ok(validatePayment("bookings", { payment_type: "تأمين", insurance_company: 1,
  insured_person: 2, insurance_card_number: "C1", insurance_pay_rate: 80 }) === "");
ok(validatePayment("bookings", { payment_type: "تأمين", insurance_company: 1,
  insurance_pay_rate: 80 }).includes("المؤمّن عليه"));
ok(validatePayment("bookings", { payment_type: "تأمين", insurance_company: 1,
  insured_person: 2, insurance_pay_rate: 80 }).includes("بطاقة"));
ok(validatePayment("bookings", { payment_type: "نقدًا" }).includes("طريقة الدفع"));
ok(validatePayment("patients", { patient_type: "تأمين", insured_person: 1,
  insurance_card_number: "C1" }) === "");
// insured persons filtered by company via group
const persons = [{ id: 1, group: 10 }, { id: 2, group: 20 }, { id: 3, group: 10 }];
const groups = [{ id: 10, company: 100 }, { id: 20, company: 200 }];
assert.deepEqual(filterInsuredPersons(persons, groups, 100).map((p) => p.id), [1, 3]); n++;
assert.deepEqual(filterInsuredPersons(persons, groups, null).map((p) => p.id), []); n++;
// payment methods filtered by type
const methods = [{ id: 1, method_type: "صندوق" }, { id: 2, method_type: "محفظة" },
  { id: 3, method_type: "بنك" }];
assert.deepEqual(filterPaymentMethods(methods, "محفظة").map((m) => m.id), [2]); n++;
assert.deepEqual(filterPaymentMethods(methods, "نقدًا").map((m) => m.id), [1, 3]); n++;
assert.deepEqual(filterPaymentMethods(methods, "تأمين").map((m) => m.id), [1, 2, 3]); n++;
console.log(`payment-fields: ${n}/${n} passed`);
