import assert from "node:assert/strict";
import { PENDING_PAYMENT, READY_DISPENSE, READY_EXECUTE,
  awaitingPayment, buildQueues, canDoctorOrder, confirmPaymentPatch,
  orderPrefill, patientDue, validateWorkflow } from "../src/workflow.js";

let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
const booking = { id: 7, code: "BKG-0007", doctor: 2, patient: 3,
  payment_type: "تأمين", insurance_company: 4, insured_person: 5,
  insurance_card_number: "C1", insurance_pay_rate: 80, payment_method: 1,
  net_amount: 5000, paid_amount: 0, status: PENDING_PAYMENT,
  payment_confirmed: false };
ok(patientDue(booking) === 1000, "insurance patient share");
ok(awaitingPayment(booking), "reception queue");
const confirmed = { ...booking, ...confirmPaymentPatch("bookings", booking) };
ok(confirmed.status === "عند الطبيب" && confirmed.paid_amount === 1000,
  "confirm routes to doctor");
ok(canDoctorOrder(confirmed), "doctor can order");
for (const ep of ["lab-requests", "radiology-requests", "pharmacy-invoices"]) {
  const p = orderPrefill(confirmed, ep, "2026-12-17");
  ok(p.booking === 7 && p.patient === 3 && p.doctor === 2 &&
     p.status === PENDING_PAYMENT && p.paid_amount === 0, `${ep} linked`);
}
const lab = { id: 1, booking: 7, patient: 3, payment_type: "نقدًا",
  net_amount: 4500, paid_amount: 0, status: PENDING_PAYMENT,
  payment_confirmed: false };
ok(confirmPaymentPatch("lab-requests", lab).status === READY_EXECUTE,
  "lab ready after payment");
ok(confirmPaymentPatch("pharmacy-invoices", lab).status === READY_DISPENSE,
  "pharmacy ready after payment");
ok(validateWorkflow("lab-requests", { ...lab, status: "نُفّذ" }),
  "execute blocked before payment");
ok(!validateWorkflow("lab-requests",
  { ...lab, status: "نُفّذ", payment_confirmed: true }), "execute allowed");
const credit = { ...lab, payment_type: "آجل", customer: 9 };
ok(confirmPaymentPatch("lab-requests", credit).paid_amount === 0,
  "credit confirmation does not invent cash");
const q = buildQueues({ bookings: [booking, confirmed],
  "lab-requests": [lab, { ...lab, id: 2, status: READY_EXECUTE,
    payment_confirmed: true }],
  "radiology-requests": [], "pharmacy-invoices": [
    { ...lab, id: 3, status: READY_DISPENSE, payment_confirmed: true }] });
ok(q.reception.length === 1 && q.doctor.length === 1 &&
   q.payment.length === 1 && q.lab.length === 1 && q.pharmacy.length === 1,
  "queues routed");
console.log(`workflow: ${n}/${n} passed`);
