// Connected patient workflow:
// reception booking -> payment confirmation -> doctor -> lab/radiology/
// pharmacy order -> payment confirmation -> execution/dispensing ->
// result back to doctor -> completion. Pure logic for unit tests.
export const PENDING_PAYMENT = "بانتظار تأكيد الدفع";
export const READY_EXECUTE = "جاهز للتنفيذ";
export const READY_DISPENSE = "جاهزة للصرف";
export const ORDER_ENDPOINTS = ["lab-requests", "radiology-requests",
  "pharmacy-invoices"];
export const BOOKING_STATUSES = [PENDING_PAYMENT, "حجز", "عند الطبيب",
  "المختبر", "الأشعة", "الصيدلية", "بانتظار النتائج", "عودة للطبيب",
  "استكمال", "ملغي"];
export const REQUEST_STATUSES = [PENDING_PAYMENT, "تحت الطلب",
  READY_EXECUTE, "نُفّذ", "أُلغي"];
export const PHARMACY_STATUSES = [PENDING_PAYMENT, READY_DISPENSE,
  "مصروفة", "مرتجعة", "ملغاة"];

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
export const docNet = (doc) => Math.max(0, round2(
  doc?.net_amount ?? (Number(doc?.amount ?? doc?.total_amount ??
    doc?.price ?? 0) - Number(doc?.discount || 0))));
export function patientDue(doc) {
  const net = docNet(doc);
  const rate = doc?.payment_type === "تأمين"
    ? Math.min(100, Math.max(0, Number(doc.insurance_pay_rate || 0))) : 0;
  return round2(net - round2(net * rate / 100));
}
export const isCancelled = (doc) => doc?.is_active === false ||
  ["ملغي", "أُلغي", "ملغاة", "مرتجعة"].includes(String(doc?.status || ""));
export function paymentConfirmed(doc) {
  if (!doc || isCancelled(doc)) return false;
  if (doc.payment_confirmed === true) return true;
  if (doc.payment_confirmed === false) return false;
  // Legacy documents already routed/executed were implicitly confirmed.
  return ["عند الطبيب", "المختبر", "الأشعة", "الصيدلية",
    "بانتظار النتائج", "عودة للطبيب", "استكمال", READY_EXECUTE,
    READY_DISPENSE, "نُفّذ", "مصروفة"].includes(String(doc.status || ""));
}
export const awaitingPayment = (doc) => Boolean(doc) && !isCancelled(doc) &&
  !paymentConfirmed(doc) &&
  [PENDING_PAYMENT, "حجز", "تحت الطلب", ""].includes(
    String(doc.status || ""));
export function confirmPaymentPatch(endpoint, doc) {
  if (!doc || isCancelled(doc))
    throw new Error("لا يمكن تأكيد دفع مستند ملغي");
  const due = patientDue(doc);
  const paid = doc.payment_type === "آجل"
    ? round2(doc.paid_amount) : Math.max(round2(doc.paid_amount), due);
  return {
    payment_confirmed: true,
    paid_amount: paid,
    ...(endpoint === "radiology-requests"
      ? { remaining_amount: Math.max(0, round2(docNet(doc) - paid)) } : {}),
    status: endpoint === "bookings" ? "عند الطبيب"
      : endpoint === "pharmacy-invoices" ? READY_DISPENSE : READY_EXECUTE,
  };
}
export function validateWorkflow(endpoint, doc) {
  const status = String(doc?.status || "");
  if (["نُفّذ", "مصروفة"].includes(status) && !paymentConfirmed(doc))
    return "لا يمكن التنفيذ أو الصرف قبل تأكيد الدفع من شاشة سير العمل";
  if (endpoint === "bookings" &&
      ["عند الطبيب", "عودة للطبيب", "استكمال"].includes(status) &&
      doc?.payment_confirmed === false && status !== "استكمال")
    return "لا يمكن توجيه المريض للطبيب قبل تأكيد الدفع";
  return "";
}
export const canDoctorOrder = (booking) => Boolean(booking) &&
  paymentConfirmed(booking) &&
  ["عند الطبيب", "عودة للطبيب", "بانتظار النتائج"].includes(
    String(booking.status || ""));
export function orderPrefill(booking, endpoint, today) {
  if (!canDoctorOrder(booking))
    throw new Error("المريض ليس عند الطبيب بعد تأكيد الدفع");
  const dateField = endpoint === "pharmacy-invoices"
    ? "invoice_date" : "request_date";
  return {
    [dateField]: today, booking: booking.id, doctor: booking.doctor,
    patient: booking.patient, payment_type: booking.payment_type || "نقدًا",
    customer: booking.customer || null,
    insurance_company: booking.insurance_company || null,
    insured_person: booking.insured_person || null,
    insurance_card_number: booking.insurance_card_number || "",
    insurance_pay_rate: booking.insurance_pay_rate || 0,
    payment_method: booking.payment_method || null,
    discount: 0, paid_amount: 0, payment_confirmed: false,
    status: PENDING_PAYMENT, is_active: true,
    notes: `طلب طبيب مرتبط بالحجز ${booking.code || booking.id}`,
  };
}
export const bookingStatusAfterOrder = (endpoint) =>
  endpoint === "lab-requests" ? "المختبر"
    : endpoint === "radiology-requests" ? "الأشعة" : "الصيدلية";
export function buildQueues(data = {}) {
  const active = (rows) => (rows || []).filter((r) => !isCancelled(r));
  const bookings = active(data.bookings);
  const lab = active(data["lab-requests"]);
  const radiology = active(data["radiology-requests"]);
  const pharmacy = active(data["pharmacy-invoices"]);
  return {
    reception: bookings.filter(awaitingPayment),
    doctor: bookings.filter((b) => paymentConfirmed(b) &&
      ["عند الطبيب", "عودة للطبيب"].includes(String(b.status || ""))),
    waitingResults: bookings.filter((b) =>
      ["المختبر", "الأشعة", "الصيدلية", "بانتظار النتائج"]
        .includes(String(b.status || ""))),
    payment: [
      ...lab.filter(awaitingPayment).map((doc) =>
        ({ endpoint: "lab-requests", doc })),
      ...radiology.filter(awaitingPayment).map((doc) =>
        ({ endpoint: "radiology-requests", doc })),
      ...pharmacy.filter(awaitingPayment).map((doc) =>
        ({ endpoint: "pharmacy-invoices", doc }))],
    lab: lab.filter((d) => paymentConfirmed(d) &&
      [READY_EXECUTE, "تحت الطلب"].includes(String(d.status || ""))),
    radiology: radiology.filter((d) => paymentConfirmed(d) &&
      [READY_EXECUTE, "تحت الطلب"].includes(String(d.status || ""))),
    pharmacy: pharmacy.filter((d) => paymentConfirmed(d) &&
      String(d.status || "") === READY_DISPENSE),
  };
}
