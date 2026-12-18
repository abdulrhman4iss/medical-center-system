// Entity configuration — same names as DB tables, Django models and API.
// field: [name, label, type?, options?]  type: text|number|date|checkbox|
// textarea|select|relation   relation options = endpoint name.
const t = (name, label) => [name, label, "text"];
const n = (name, label) => [name, label, "number"];
const d = (name, label) => [name, label, "date"];
const b = (name, label) => [name, label, "checkbox"];
const ta = (name, label) => [name, label, "textarea"];
const sel = (name, label, options) => [name, label, "select", options];
const rel = (name, label, endpoint) => [name, label, "relation", endpoint];
const auto = (name, label) => [name, label, "auto"];
const code = auto("code", "الرمز (تلقائي)");
const active = b("is_active", "نشط");
const contact = [t("phone", "الهاتف"), t("email", "البريد الإلكتروني"),
                 ta("address", "العنوان")];
const credit = [n("credit_allowance_rate", "نسبة التسميح الائتماني %"),
                n("credit_limit", "الحد الائتماني")];
const payType = sel("payment_type", "نوع الدفع",
                    ["نقدًا", "آجل", "تأمين", "محفظة"]);
const totals = [auto("total_amount", "الإجمالي (تلقائي)"), n("discount", "الخصم"),
                n("insurance_pay_rate", "نسبة دفع التأمين %"),
                auto("net_amount", "الصافي (تلقائي)")];

export const GROUPS = [
  ["المحاسبة والأستاذ العام", [
    ["chart-accounts", "شجرة الدليل المحاسبي", [
      auto("code", "رقم الحساب (تلقائي)"), t("name", "اسم الحساب"),
      rel("parent", "الحساب الأب", "chart-accounts"), auto("level", "المستوى (تلقائي)"),
      sel("nature", "الطبيعة", ["مدين", "دائن"]), active]],
    ["account-balances", "أرصدة الحسابات بالعملات", [
      rel("account", "الحساب", "chart-accounts"),
      rel("fiscal_year", "السنة المالية", "fiscal-years"),
      rel("currency", "العملة", "currencies"),
      n("debit", "مدين"), n("credit", "دائن"), t("note", "ملاحظة")]],
    ["journal-entries", "القيود المحاسبية", [
      code, d("entry_date", "تاريخ القيد"), ta("description", "البيان"),
      sel("source_type", "نوع المصدر",
          ["يدوي", "حجز واستقبال", "فاتورة شراء", "فاتورة صيدلية",
           "طلب مختبر", "طلب أشعة", "رصيد افتتاحي"]),
      n("source_id", "رقم المصدر (ID)"),
      rel("currency", "العملة", "currencies"),
      b("is_posted", "مرحّل"), auto("reference", "المرجع (تلقائي)"), active]],
    ["journal-lines", "سطور القيود", [
      rel("entry", "القيد", "journal-entries"),
      rel("account", "الحساب", "chart-accounts"),
      n("debit", "مدين"), n("credit", "دائن"), t("note", "ملاحظة")]],
    ["payment-methods", "طرق الدفع", [
      auto("code", "رمز الدفع (تلقائي)"), t("name", "اسم الحساب"),
      sel("method_type", "نوع الحساب", ["صندوق", "محفظة", "بنك"]),
      rel("account", "حساب الأستاذ العام", "chart-accounts"),
      rel("user", "رقم المستخدم", "users"), active]],
    ["currencies", "العملات وأسعار الصرف", [
      auto("code", "رمز العملة (تلقائي)"), t("name_ar", "الاسم بالعربي"),
      t("name_en", "الاسم بالإنجليزي"), n("exchange_rate", "سعر الصرف"),
      active]],
    ["fiscal-years", "السنوات المالية", [
      code, t("name", "السنة المالية"), d("start_date", "من تاريخ"),
      d("end_date", "إلى تاريخ"), b("is_closed", "مغلقة"), active]],
  ]],
  ["العملاء والتأمين", [
    ["customers", "العملاء", [
      code, t("name_ar", "اسم العميل"), t("name_en", "الاسم بالإنجليزي"),
      t("commercial_name", "الاسم التجاري"), ...contact,
      rel("account", "حساب الأستاذ العام", "chart-accounts"),
      ...credit, active]],
    ["insurance-companies", "شركات التأمين", [
      code, t("name_ar", "اسم شركة التأمين"),
      t("name_en", "الاسم بالإنجليزي"),
      t("commercial_name", "الاسم التجاري"), ...contact,
      rel("account", "رقم الحساب (الأستاذ العام)", "chart-accounts"),
      n("interest_rate", "نسبة الفائدة %"), ...credit, active]],
    ["insurance-groups", "مجموعات المؤمّنين", [
      code, rel("company", "شركة التأمين", "insurance-companies"),
      t("name", "اسم جهة التأمين"), ...credit, active]],
    ["insured-persons", "المؤمّن عليهم", [
      code, rel("group", "جهة التأمين", "insurance-groups"),
      t("name", "اسم المؤمّن عليه"), t("card_number", "رقم بطاقة التأمين"),
      rel("account", "حسابه في الأستاذ العام", "chart-accounts"),
      n("insurance_rate", "نسبة التأمين %"),
      n("company_rate", "نسبة الشركة %"),
      sel("relation", "الصلة",
          ["موظف", "زوجة", "ابن", "ابنة", "أب", "أم", "أخرى"]),
      ...credit, t("phone", "الهاتف"), active]],
    ["suppliers", "الموردون", [
      code, t("name_ar", "اسم المورد"), t("name_en", "الاسم بالإنجليزي"),
      t("commercial_name", "الاسم التجاري"), ...contact,
      rel("account", "حساب الأستاذ العام", "chart-accounts"),
      ...credit, active]],
  ]],
  ["المخزون والمشتريات", [
    ["branches", "الفروع", [
      code, t("name", "اسم الفرع"), ta("address", "العنوان"),
      t("phone", "الهاتف"),
      rel("account", "حساب الأستاذ العام", "chart-accounts"), active]],
    ["warehouses", "المخازن", [
      code, rel("branch", "الفرع", "branches"), t("name", "اسم المخزن"),
      sel("warehouse_type", "النوع",
          ["العيادة", "الصيدلية", "المختبر", "الأشعة", "عام"]), active]],
    ["items", "الأصناف والباركود", [
      code, auto("barcode", "الباركود (تلقائي)"), t("name_ar", "اسم الصنف"),
      t("name_en", "الاسم بالإنجليزي"), t("category", "التصنيف"),
      t("smallest_unit", "أصغر وحدة"), t("unit_name", "الوحدة"),
      n("unit_contains", "تحتوي على"), n("purchase_price", "سعر الشراء"),
      n("sale_price", "سعر البيع"), n("quantity", "الكمية"),
      rel("warehouse", "المخزن", "warehouses"),
      rel("supplier", "المورد", "suppliers"), active]],
    ["purchase-invoices", "فواتير الشراء", [
      code, auto("invoice_no", "رقم الفاتورة (تلقائي)"), d("invoice_date", "التاريخ"),
      sel("payment_type", "نوع الدفع", ["نقدًا", "آجل"]),
      rel("payment_method", "طريقة الدفع", "payment-methods"),
      rel("supplier", "المورد", "suppliers"),
      rel("branch", "الفرع", "branches"),
      rel("warehouse", "المخزن", "warehouses"),
      rel("currency", "العملة", "currencies"),
      n("discount", "الخصم"), n("tax", "الضريبة"),
      auto("total_amount", "الإجمالي (تلقائي)"), auto("net_amount", "الصافي (تلقائي)"), n("paid_amount", "المدفوع"), ta("notes", "ملاحظات"), active]],
    ["purchase-invoice-items", "بنود فواتير الشراء", [
      rel("invoice", "الفاتورة", "purchase-invoices"),
      rel("item", "الصنف", "items"), n("quantity", "الكمية"),
      n("purchase_price", "سعر الشراء"), n("sale_price", "سعر البيع"),
      n("tax", "الضريبة")]],
  ]],
  ["المستخدمون والصلاحيات", [
    ["users", "المستخدمون", [
      auto("user_number", "رقم المستخدم (تلقائي)"), t("username", "اسم المستخدم"), t("first_name", "الاسم الأول"),
      t("last_name", "الاسم الأخير"), t("email", "البريد الإلكتروني"),
      t("password", "كلمة السر (للتغيير فقط)"),
      b("is_staff", "موظف إدارة"), active]],
    ["permissions", "الصلاحيات", [
      code, t("name", "اسم الصلاحية"), auto("program_name", "الاسم البرمجي (تلقائي)"),
      t("interface_name", "الواجهة"),
      rel("parent", "الصلاحية الأب", "permissions"), active]],
    ["user-permissions", "صلاحيات المستخدمين", [
      rel("user", "المستخدم", "users"),
      rel("permission", "الصلاحية", "permissions"),
      b("can_view", "عرض"), b("can_add", "إضافة"),
      b("can_edit", "تعديل"), b("can_delete", "حذف")]],
  ]],
  ["العيادة والاستقبال", [
    ["clinics", "العيادات", [
      code, t("name_ar", "اسم العيادة"), t("name_en", "الاسم بالإنجليزي"),
      n("price", "سعر الخدمة"), active]],
    ["doctors", "الأطباء", [
      code, t("name_ar", "اسم الطبيب"), t("name_en", "الاسم بالإنجليزي"),
      t("specialty", "التخصص"), t("qualification", "المؤهل"),
      n("experience_years", "سنوات الخبرة"),
      rel("clinic", "العيادة", "clinics"), d("birth_date", "تاريخ الميلاد"),
      sel("gender", "الجنس", ["ذكر", "أنثى"]), t("nationality", "الجنسية"), t("country", "الدولة"),
      ...contact, active]],
    ["patients", "المرضى", [
      code, t("national_id", "رقم الهوية"), t("name_ar", "اسم المريض"), t("name_en", "الاسم بالإنجليزي"),
      d("birth_date", "تاريخ الميلاد"), t("blood_type", "فصيلة الدم"),
      n("height", "الطول"), n("weight", "الوزن"),
      ta("health_status", "الحالة الصحية"),
      sel("patient_type", "نوع المريض", ["فردي", "عميل", "تأمين"]),
      rel("customer", "العميل", "customers"),
      rel("insured_person", "المؤمّن عليه", "insured-persons"),
      t("insurance_card_number", "رقم بطاقة التأمين"),
      t("emergency_phone", "هاتف جهة اتصال أخرى"),
      t("emergency_relation", "الصلة"), ...contact, active]],
    ["bookings", "الاستقبال والحجز", [
      code, d("booking_date", "تاريخ الحجز"), t("booking_time", "وقت الحجز"),
      rel("clinic", "العيادة", "clinics"),
      rel("doctor", "الطبيب", "doctors"),
      rel("patient", "المريض", "patients"), payType,
      rel("customer", "العميل (آجل)", "customers"),
      rel("insurance_company", "شركة التأمين", "insurance-companies"),
      rel("insured_person", "المؤمّن عليه", "insured-persons"),
      t("insurance_card_number", "رقم بطاقة التأمين"),
      rel("payment_method", "طريقة الدفع", "payment-methods"),
      auto("entry_number", "رقم الدخول اليومي (تلقائي)"), auto("amount", "الإجمالي (تلقائي)"),
      n("discount", "الخصم"),
      n("insurance_pay_rate", "نسبة دفع التأمين %"),
      auto("net_amount", "الصافي (تلقائي)"), n("paid_amount", "المدفوع"),
      b("payment_confirmed", "تم تأكيد الدفع"),
      sel("status", "حالة سير العمل",
          ["بانتظار تأكيد الدفع", "حجز", "عند الطبيب", "الصيدلية",
           "الأشعة", "المختبر", "بانتظار النتائج", "عودة للطبيب",
           "استكمال", "ملغي"]),
      ta("initial_diagnosis", "التشخيص الأولي"), active]],
    ["booking-items", "بنود الحجوزات", [
      rel("booking", "الحجز", "bookings"),
      rel("clinic", "الخدمة / العيادة", "clinics"),
      n("quantity", "الكمية"), n("price", "السعر")]],
    ["diagnoses", "التشخيص", [
      code, rel("booking", "الحجز", "bookings"),
      rel("patient", "المريض", "patients"),
      rel("doctor", "الطبيب", "doctors"), ta("diagnosis", "التشخيص"),
      ta("notes", "ملاحظات"), active]],
    ["diagnosis-services", "خدمات التشخيص", [
      rel("diagnosis", "التشخيص", "diagnoses"),
      t("service_name", "اسم الخدمة"),
      sel("service_type", "نوع الخدمة", ["فحص", "علاج", "أشعة"]),
      n("price", "السعر")]],
  ]],
  ["الأشعة", [
    ["radiology-services", "خدمات الأشعة", [
      code, t("name_ar", "اسم الخدمة"), t("name_en", "الاسم بالإنجليزي"), t("device_type", "نوع الجهاز"),
      n("price", "السعر"), active]],
    ["radiology-requests", "طلبات الأشعة", [
      code, d("request_date", "تاريخ الطلب"),
      rel("doctor", "الطبيب الطالب", "doctors"),
      rel("patient", "المريض", "patients"),
      rel("booking", "الحجز المرتبط", "bookings"),
      rel("service", "خدمة الأشعة", "radiology-services"),
      auto("price", "الإجمالي (تلقائي)"), payType,
      rel("wallet_account", "حساب المحفظة", "chart-accounts"),
      n("discount", "الخصم"), auto("net_amount", "الصافي (تلقائي)"),
      n("paid_amount", "المدفوع"), auto("remaining_amount", "المتبقي (تلقائي)"),
      b("payment_confirmed", "تم تأكيد الدفع"),
      sel("status", "حالة سير العمل",
          ["بانتظار تأكيد الدفع", "تحت الطلب", "جاهز للتنفيذ",
           "نُفّذ", "أُلغي"]),
      rel("customer", "العميل", "customers"),
      rel("insurance_company", "شركة التأمين", "insurance-companies"),
      rel("insured_person", "المؤمّن عليه", "insured-persons"),
      t("insurance_card_number", "رقم بطاقة التأمين"),
      rel("payment_method", "طريقة الدفع", "payment-methods"),
      n("insurance_pay_rate", "نسبة دفع التأمين %"),
      ta("notes", "ملاحظات"), active]],
    ["radiology-request-items", "بنود طلبات الأشعة", [
      rel("request", "طلب الأشعة", "radiology-requests"),
      rel("service", "خدمة الأشعة", "radiology-services"),
      n("quantity", "الكمية"), n("price", "السعر")]],
    ["radiology-results", "نتائج الأشعة", [
      rel("request", "طلب الأشعة", "radiology-requests"),
      ta("result", "النتيجة"),
      rel("executed_doctor", "الطبيب المنفذ", "doctors"),
      d("result_date", "تاريخ النتيجة")]],
  ]],
  ["المختبر", [
    ["lab-groups", "مجموعات الفحوصات", [
      code, t("name_ar", "اسم المجموعة"), t("name_en", "الاسم بالإنجليزي"),
      t("group_type", "نوع المجموعة"), active]],
    ["lab-tests", "الفحوصات", [
      code, auto("barcode", "الباركود (تلقائي)"), t("name_ar", "اسم الفحص"),
      t("name_en", "الاسم بالإنجليزي"), n("price", "التسعيرة"),
      t("price_status", "حالة السعر"), t("sample_type", "نوع العينة"),
      ta("statement", "البيان"), ta("normal_range", "الوضع الطبيعي"),
      rel("group", "المجموعة", "lab-groups"), active]],
    ["lab-requests", "طلبات الفحص", [
      code, d("request_date", "تاريخ الطلب"),
      rel("doctor", "الطبيب الطالب", "doctors"),
      rel("patient", "المريض", "patients"),
      rel("booking", "الحجز المرتبط", "bookings"), payType,
      rel("customer", "العميل (آجل)", "customers"),
      rel("insurance_company", "شركة التأمين", "insurance-companies"),
      rel("insured_person", "المؤمّن عليه", "insured-persons"),
      t("insurance_card_number", "رقم بطاقة التأمين"),
      rel("payment_method", "طريقة الدفع", "payment-methods"),
      ...totals, n("paid_amount", "المدفوع"),
      b("payment_confirmed", "تم تأكيد الدفع"),
      sel("status", "حالة سير العمل",
          ["بانتظار تأكيد الدفع", "تحت الطلب", "جاهز للتنفيذ",
           "نُفّذ", "أُلغي"]),
      ta("notes", "ملاحظات"), active]],
    ["lab-request-items", "بنود طلبات الفحص", [
      rel("request", "طلب الفحص", "lab-requests"),
      rel("test", "الفحص", "lab-tests"), auto("barcode", "الباركود (تلقائي)"),
      n("quantity", "الكمية"), n("price", "السعر")]],
    ["lab-results", "نتائج الفحوصات", [
      rel("request", "طلب الفحص", "lab-requests"),
      rel("test", "الفحص", "lab-tests"), ta("result", "النتيجة"),
      ta("normal_range", "الوضع الطبيعي"),
      rel("executed_doctor", "الطبيب المنفذ", "doctors"),
      d("result_date", "تاريخ النتيجة")]],
  ]],
  ["الصيدلية", [
    ["medicine-groups", "مجموعات العلاجات", [
      code, t("name_ar", "اسم المجموعة"), t("name_en", "الاسم بالإنجليزي"),
      t("group_type", "نوع المجموعة"), active]],
    ["medicine-categories", "تصنيفات العلاجات", [
      code, t("name_ar", "اسم التصنيف"), t("name_en", "الاسم بالإنجليزي"),
      active]],
    ["medicines", "الأدوية", [
      code, auto("barcode", "الباركود (تلقائي)"),
      rel("group", "المجموعة", "medicine-groups"),
      rel("category", "التصنيف", "medicine-categories"),
      t("name_ar", "اسم العلاج"), t("name_en", "الاسم بالإنجليزي"),
      t("dosage_form", "الشكل الدوائي"), t("concentration", "التركيز"),
      n("packets_per_carton", "باكتات في الكرتون"),
      n("strips_per_packet", "أشرطة في الباكت"),
      n("pills_per_strip", "حبات في الشريط"),
      n("purchase_price", "سعر شراء الباكت"),
      n("sale_price", "سعر بيع الباكت"),
      auto("carton_price", "سعر الكرتون (تلقائي)"),
      auto("strip_price", "سعر الشريط (تلقائي)"),
      auto("pill_price", "سعر الحبة (تلقائي)"),
      auto("half_pill_price", "سعر نص الحبة (تلقائي)"),
      n("quantity", "المخزون (باكت)"),
      auto("stock_breakdown", "المخزون مفصّل (تلقائي)"),
      rel("supplier", "المورد", "suppliers"), active]],
    ["pharmacy-invoices", "فواتير الصيدلية", [
      code, d("invoice_date", "تاريخ الفاتورة"),
      rel("doctor", "الطبيب", "doctors"),
      rel("patient", "المريض", "patients"),
      rel("booking", "الحجز المرتبط", "bookings"), payType,
      rel("customer", "العميل (آجل)", "customers"),
      rel("insurance_company", "شركة التأمين", "insurance-companies"),
      rel("insured_person", "المؤمّن عليه", "insured-persons"),
      t("insurance_card_number", "رقم بطاقة التأمين"),
      rel("payment_method", "طريقة الدفع", "payment-methods"),
      ...totals, n("paid_amount", "المدفوع"),
      b("payment_confirmed", "تم تأكيد الدفع"),
      sel("status", "حالة سير العمل",
          ["بانتظار تأكيد الدفع", "جاهزة للصرف", "مصروفة",
           "مرتجعة", "ملغاة"]),
      ta("notes", "ملاحظات"), active]],
    ["pharmacy-invoice-items", "بنود فواتير الصيدلية", [
      rel("invoice", "الفاتورة", "pharmacy-invoices"),
      rel("medicine", "العلاج", "medicines"), auto("barcode", "الباركود (تلقائي)"),
      sel("unit", "الوحدة", ["كرتون", "باكت", "شريط", "حبة", "نص حبة"]),
      n("quantity", "الكمية"), n("sale_price", "سعر الوحدة (تلقائي)")]],
  ]],
];

export const ENTITIES = Object.fromEntries(
  GROUPS.flatMap(([, items]) => items.map(
    ([endpoint, title, fields]) => [endpoint, { endpoint, title, fields }])));
