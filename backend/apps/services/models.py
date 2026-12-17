"""Radiology, laboratory, pharmacy."""
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models

from apps.accounting.models import (ChartAccount, Customer, InsuranceCompany,
                                    InsuredPerson, PaymentMethod, Supplier)
from apps.clinic.models import Booking, Doctor, Patient
from apps.common import (MONEY, PERCENT, Coded, TimeStamped,
                         clean_payment_fields, next_code, validate_invoice)

PROTECT = dict(on_delete=models.PROTECT)
CASCADE = dict(on_delete=models.CASCADE)
PAYMENT = [("نقدًا", "نقدًا"), ("آجل", "آجل"), ("تأمين", "تأمين"), ("محفظة", "محفظة")]


# ---------- Radiology ----------
class RadiologyService(Coded):
    name_ar = models.CharField(max_length=255, verbose_name="اسم خدمة الأشعة")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    device_type = models.CharField(max_length=150, blank=True, verbose_name="نوع الجهاز")
    price = models.DecimalField(verbose_name="السعر", **MONEY)

    class Meta(Coded.Meta):
        verbose_name = "خدمة أشعة"
        verbose_name_plural = "خدمات الأشعة"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class RadiologyRequest(Coded):
    STATUS = [(s, s) for s in ["بانتظار تأكيد الدفع", "تحت الطلب",
                                "جاهز للتنفيذ", "نُفّذ", "أُلغي"]]
    request_date = models.DateField(verbose_name="تاريخ الطلب")
    doctor = models.ForeignKey(Doctor, null=True, blank=True,
                               related_name="radiology_requests",
                               verbose_name="الطبيب الطالب", **PROTECT)
    patient = models.ForeignKey(Patient, related_name="radiology_requests",
                                verbose_name="المريض", **PROTECT)
    booking = models.ForeignKey(Booking, null=True, blank=True,
                                related_name="radiology_requests",
                                verbose_name="الحجز المرتبط", **PROTECT)
    service = models.ForeignKey(RadiologyService, related_name="requests",
                                verbose_name="خدمة الأشعة", **PROTECT)
    price = models.DecimalField(verbose_name="السعر", **MONEY)
    payment_type = models.CharField(max_length=10, choices=PAYMENT, default="نقدًا",
                                    verbose_name="نوع الدفع")
    wallet_account = models.ForeignKey(ChartAccount, null=True, blank=True,
                                       related_name="radiology_requests",
                                       verbose_name="حساب المحفظة", **PROTECT)
    discount = models.DecimalField(verbose_name="الخصم", **MONEY)
    net_amount = models.DecimalField(verbose_name="الصافي", **MONEY)
    paid_amount = models.DecimalField(verbose_name="المدفوع", **MONEY)
    remaining_amount = models.DecimalField(verbose_name="المتبقي", **MONEY)
    payment_confirmed = models.BooleanField(
        default=False, verbose_name="تم تأكيد الدفع")
    status = models.CharField(max_length=30, choices=STATUS,
                              default="بانتظار تأكيد الدفع",
                              verbose_name="حالة سير العمل")
    customer = models.ForeignKey(Customer, null=True, blank=True,
                                 related_name="radiology_requests",
                                 verbose_name="العميل", **PROTECT)
    insurance_company = models.ForeignKey(InsuranceCompany, null=True, blank=True,
                                          related_name="radiology_requests",
                                          verbose_name="شركة التأمين", **PROTECT)
    insured_person = models.ForeignKey(InsuredPerson, null=True, blank=True,
                                       related_name="radiology_requests",
                                       verbose_name="المؤمّن عليه", **PROTECT)
    insurance_card_number = models.CharField(
        max_length=60, blank=True, verbose_name="رقم بطاقة التأمين")
    payment_method = models.ForeignKey(PaymentMethod, null=True, blank=True,
                                       related_name="radiology_requests",
                                       verbose_name="طريقة الدفع", **PROTECT)
    insurance_pay_rate = models.DecimalField(
        verbose_name="نسبة دفع التأمين %", **PERCENT)
    notes = models.TextField(blank=True, verbose_name="ملاحظات")

    class Meta(Coded.Meta):
        verbose_name = "طلب أشعة"
        verbose_name_plural = "طلبات الأشعة"

    def clean(self):
        clean_payment_fields(self)
        validate_invoice(self.price, self.discount, self.paid_amount,
                         self.payment_type, self.insurance_pay_rate,
                         self.insurance_company_id)
        if self.status == "نُفّذ" and not self.payment_confirmed:
            raise ValidationError(
                "لا يمكن تنفيذ الأشعة قبل تأكيد الدفع")

    def save(self, *args, **kwargs):
        self.clean()
        self.net_amount = max(self.price - self.discount, 0)
        self.remaining_amount = max(self.net_amount - self.paid_amount, 0)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.patient.name_ar}"


class RadiologyRequestItem(TimeStamped):
    request = models.ForeignKey(RadiologyRequest, related_name="items",
                                verbose_name="طلب الأشعة", **CASCADE)
    service = models.ForeignKey(RadiologyService, related_name="request_items",
                                verbose_name="خدمة الأشعة", **PROTECT)
    quantity = models.DecimalField(verbose_name="الكمية", **MONEY)
    price = models.DecimalField(verbose_name="السعر", **MONEY)

    class Meta:
        verbose_name = "بند طلب أشعة"
        verbose_name_plural = "بنود طلبات الأشعة"

    @property
    def line_total(self):
        return self.quantity * self.price

    def __str__(self):
        return f"{self.request.code} / {self.service.name_ar}"


class RadiologyResult(TimeStamped):
    request = models.ForeignKey(RadiologyRequest, related_name="results",
                                verbose_name="طلب الأشعة", **CASCADE)
    result = models.TextField(verbose_name="النتيجة")
    executed_doctor = models.ForeignKey(Doctor, null=True, blank=True,
                                        related_name="radiology_results",
                                        verbose_name="الطبيب المنفذ", **PROTECT)
    result_date = models.DateField(verbose_name="تاريخ النتيجة")

    class Meta:
        verbose_name = "نتيجة أشعة"
        verbose_name_plural = "نتائج الأشعة"

    def __str__(self):
        return f"{self.request.code} - نتيجة"


# ---------- Laboratory ----------
class LabGroup(Coded):
    name_ar = models.CharField(max_length=255, verbose_name="اسم مجموعة الفحوصات")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    group_type = models.CharField(max_length=100, blank=True, verbose_name="نوع المجموعة")

    class Meta(Coded.Meta):
        verbose_name = "مجموعة فحوصات"
        verbose_name_plural = "مجموعات الفحوصات"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class LabTest(Coded):
    barcode = models.CharField(max_length=60, unique=True, blank=True,
                               verbose_name="الباركود")
    name_ar = models.CharField(max_length=255, verbose_name="اسم الفحص")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    price = models.DecimalField(verbose_name="التسعيرة", **MONEY)
    price_status = models.CharField(max_length=50, blank=True, verbose_name="حالة السعر")
    sample_type = models.CharField(max_length=150, blank=True, verbose_name="نوع العينة")
    statement = models.TextField(blank=True, verbose_name="البيان")
    normal_range = models.TextField(blank=True, verbose_name="الوضع الطبيعي")
    group = models.ForeignKey(LabGroup, null=True, blank=True,
                              related_name="tests", verbose_name="المجموعة",
                              **PROTECT)

    class Meta(Coded.Meta):
        verbose_name = "فحص مختبر"
        verbose_name_plural = "فحوصات المختبر"

    def save(self, *args, **kwargs):
        if not self.barcode:
            self.barcode = next_code(type(self), "barcode", "BC")
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class LabRequest(Coded):
    request_date = models.DateField(verbose_name="تاريخ الطلب")
    doctor = models.ForeignKey(Doctor, null=True, blank=True,
                               related_name="lab_requests",
                               verbose_name="الطبيب الطالب", **PROTECT)
    patient = models.ForeignKey(Patient, related_name="lab_requests",
                                verbose_name="المريض", **PROTECT)
    booking = models.ForeignKey(Booking, null=True, blank=True,
                                related_name="lab_requests",
                                verbose_name="الحجز المرتبط", **PROTECT)
    payment_type = models.CharField(max_length=10, choices=PAYMENT, default="نقدًا",
                                    verbose_name="نوع الدفع")
    total_amount = models.DecimalField(verbose_name="الإجمالي", **MONEY)
    discount = models.DecimalField(verbose_name="الخصم", **MONEY)
    insurance_pay_rate = models.DecimalField(
        verbose_name="نسبة دفع التأمين %", **PERCENT)
    net_amount = models.DecimalField(verbose_name="الصافي", **MONEY)
    customer = models.ForeignKey(Customer, null=True, blank=True,
                                 related_name="lab_requests",
                                 verbose_name="العميل (آجل)", **PROTECT)
    insurance_company = models.ForeignKey(InsuranceCompany, null=True, blank=True,
                                          related_name="lab_requests",
                                          verbose_name="شركة التأمين", **PROTECT)
    insured_person = models.ForeignKey(InsuredPerson, null=True, blank=True,
                                       related_name="lab_requests",
                                       verbose_name="المؤمّن عليه", **PROTECT)
    insurance_card_number = models.CharField(
        max_length=60, blank=True, verbose_name="رقم بطاقة التأمين")
    payment_method = models.ForeignKey(PaymentMethod, null=True, blank=True,
                                       related_name="lab_requests",
                                       verbose_name="طريقة الدفع", **PROTECT)
    paid_amount = models.DecimalField(verbose_name="المدفوع", **MONEY)
    payment_confirmed = models.BooleanField(
        default=False, verbose_name="تم تأكيد الدفع")
    status = models.CharField(
        max_length=30, default="بانتظار تأكيد الدفع",
        choices=[(s, s) for s in ["بانتظار تأكيد الدفع", "تحت الطلب",
                                  "جاهز للتنفيذ", "نُفّذ", "أُلغي"]],
        verbose_name="حالة سير العمل")
    notes = models.TextField(blank=True, verbose_name="ملاحظات")

    class Meta(Coded.Meta):
        verbose_name = "طلب فحص"
        verbose_name_plural = "طلبات الفحص"

    def clean(self):
        clean_payment_fields(self)
        validate_invoice(self.total_amount, self.discount, self.paid_amount,
                         self.payment_type, self.insurance_pay_rate,
                         self.insurance_company_id)
        if self.status == "نُفّذ" and not self.payment_confirmed:
            raise ValidationError(
                "لا يمكن تنفيذ المختبر قبل تأكيد الدفع")

    def save(self, *args, **kwargs):
        self.clean()
        self.net_amount = max(self.total_amount - self.discount, 0)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.patient.name_ar}"


class LabRequestItem(TimeStamped):
    request = models.ForeignKey(LabRequest, related_name="items",
                                verbose_name="طلب الفحص", **CASCADE)
    test = models.ForeignKey(LabTest, related_name="request_items",
                             verbose_name="الفحص", **PROTECT)
    barcode = models.CharField(max_length=60, blank=True, verbose_name="الباركود")
    quantity = models.DecimalField(max_digits=18, decimal_places=2, default=1, validators=[MinValueValidator(Decimal("0.01"))], verbose_name="الكمية")
    price = models.DecimalField(verbose_name="السعر", **MONEY)

    class Meta:
        verbose_name = "بند طلب فحص"
        verbose_name_plural = "بنود طلبات الفحص"

    def save(self, *args, **kwargs):
        self.barcode = self.test.barcode
        super().save(*args, **kwargs)

    @property
    def line_total(self):
        return self.quantity * self.price

    def __str__(self):
        return f"{self.request.code} / {self.test.name_ar}"


class LabResult(TimeStamped):
    request = models.ForeignKey(LabRequest, related_name="results",
                                verbose_name="طلب الفحص", **CASCADE)
    test = models.ForeignKey(LabTest, related_name="results",
                             verbose_name="الفحص", **PROTECT)
    result = models.TextField(blank=True, verbose_name="النتيجة")
    normal_range = models.TextField(blank=True, verbose_name="الوضع الطبيعي")
    executed_doctor = models.ForeignKey(Doctor, null=True, blank=True,
                                        related_name="lab_results",
                                        verbose_name="الطبيب المنفذ", **PROTECT)
    result_date = models.DateField(verbose_name="تاريخ النتيجة")

    class Meta:
        verbose_name = "نتيجة فحص"
        verbose_name_plural = "نتائج الفحوصات"

    def __str__(self):
        return f"{self.request.code} / {self.test.name_ar}"


# ---------- Pharmacy ----------
class MedicineGroup(Coded):
    name_ar = models.CharField(max_length=255, verbose_name="اسم مجموعة العلاجات")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    group_type = models.CharField(max_length=100, blank=True, verbose_name="نوع المجموعة")

    class Meta(Coded.Meta):
        verbose_name = "مجموعة علاجات"
        verbose_name_plural = "مجموعات العلاجات"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class MedicineCategory(Coded):
    name_ar = models.CharField(max_length=255, verbose_name="اسم التصنيف")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")

    class Meta(Coded.Meta):
        verbose_name = "تصنيف علاج"
        verbose_name_plural = "تصنيفات العلاجات"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class Medicine(Coded):
    barcode = models.CharField(max_length=60, unique=True, blank=True,
                               verbose_name="الباركود")
    group = models.ForeignKey(MedicineGroup, null=True, blank=True,
                              related_name="medicines", verbose_name="المجموعة",
                              **PROTECT)
    category = models.ForeignKey(MedicineCategory, null=True, blank=True,
                                 related_name="medicines", verbose_name="التصنيف",
                                 **PROTECT)
    name_ar = models.CharField(max_length=255, verbose_name="اسم العلاج")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    dosage_form = models.CharField(max_length=100, blank=True,
                                   verbose_name="الشكل الدوائي")
    concentration = models.CharField(max_length=100, blank=True,
                                     verbose_name="التركيز")
    smallest_unit = models.CharField(max_length=50, default="شريط",
                                     verbose_name="أصغر وحدة")
    unit_name = models.CharField(max_length=50, default="باكت", verbose_name="الوحدة")
    unit_contains = models.PositiveIntegerField(default=1, validators=[MinValueValidator(1)], verbose_name="تحتوي على")
    # Packaging: كرتون > باكت > شريط > حبة. Stock and prices are per باكت;
    # strip/pill/half-pill prices and stock effects derive automatically.
    packets_per_carton = models.PositiveIntegerField(
        default=1, validators=[MinValueValidator(1)],
        verbose_name="باكتات في الكرتون")
    strips_per_packet = models.PositiveIntegerField(
        default=1, validators=[MinValueValidator(1)],
        verbose_name="أشرطة في الباكت")
    pills_per_strip = models.PositiveIntegerField(
        default=1, validators=[MinValueValidator(1)],
        verbose_name="حبات في الشريط")
    purchase_price = models.DecimalField(verbose_name="سعر شراء الباكت", **MONEY)
    sale_price = models.DecimalField(verbose_name="سعر بيع الباكت", **MONEY)
    quantity = models.DecimalField(
        max_digits=18, decimal_places=4, default=0,
        validators=[MinValueValidator(0)], verbose_name="المخزون (باكت)")
    supplier = models.ForeignKey(Supplier, null=True, blank=True,
                                 related_name="medicines", verbose_name="المورد",
                                 **PROTECT)

    class Meta(Coded.Meta):
        verbose_name = "علاج"
        verbose_name_plural = "الأدوية"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"

    @property
    def pills_per_packet(self):
        return (self.strips_per_packet or self.unit_contains or 1) * \
            (self.pills_per_strip or 1)

    def unit_factor_packets(self, unit):
        """How many packets one `unit` equals (stock is in packets)."""
        from decimal import Decimal
        strips = self.strips_per_packet or self.unit_contains or 1
        return {
            "كرتون": Decimal(self.packets_per_carton or 1),
            "شريط": Decimal(1) / strips,
            "حبة": Decimal(1) / self.pills_per_packet,
            "نص حبة": Decimal("0.5") / self.pills_per_packet,
        }.get(unit, Decimal(1))

    def unit_price(self, unit):
        return (self.sale_price * self.unit_factor_packets(unit)).quantize(
            self.sale_price.__class__("0.01"))

    def save(self, *args, **kwargs):
        if not self.barcode:
            self.barcode = next_code(type(self), "barcode", "BC")
        super().save(*args, **kwargs)


class PharmacyInvoice(Coded):
    invoice_date = models.DateField(verbose_name="تاريخ الفاتورة")
    doctor = models.ForeignKey(Doctor, null=True, blank=True,
                               related_name="pharmacy_invoices",
                               verbose_name="الطبيب", **PROTECT)
    patient = models.ForeignKey(Patient, null=True, blank=True,
                                related_name="pharmacy_invoices",
                                verbose_name="المريض", **PROTECT)
    booking = models.ForeignKey(Booking, null=True, blank=True,
                                related_name="pharmacy_invoices",
                                verbose_name="الحجز المرتبط", **PROTECT)
    payment_type = models.CharField(max_length=10, choices=PAYMENT, default="نقدًا",
                                    verbose_name="نوع الدفع")
    total_amount = models.DecimalField(verbose_name="الإجمالي", **MONEY)
    discount = models.DecimalField(verbose_name="الخصم", **MONEY)
    insurance_pay_rate = models.DecimalField(
        verbose_name="نسبة دفع التأمين %", **PERCENT)
    net_amount = models.DecimalField(verbose_name="الصافي", **MONEY)
    customer = models.ForeignKey(Customer, null=True, blank=True,
                                 related_name="pharmacy_invoices",
                                 verbose_name="العميل (آجل)", **PROTECT)
    insurance_company = models.ForeignKey(InsuranceCompany, null=True, blank=True,
                                          related_name="pharmacy_invoices",
                                          verbose_name="شركة التأمين", **PROTECT)
    insured_person = models.ForeignKey(InsuredPerson, null=True, blank=True,
                                       related_name="pharmacy_invoices",
                                       verbose_name="المؤمّن عليه", **PROTECT)
    insurance_card_number = models.CharField(
        max_length=60, blank=True, verbose_name="رقم بطاقة التأمين")
    payment_method = models.ForeignKey(PaymentMethod, null=True, blank=True,
                                       related_name="pharmacy_invoices",
                                       verbose_name="طريقة الدفع", **PROTECT)
    paid_amount = models.DecimalField(verbose_name="المدفوع", **MONEY)
    payment_confirmed = models.BooleanField(
        default=False, verbose_name="تم تأكيد الدفع")
    status = models.CharField(
        max_length=30, default="بانتظار تأكيد الدفع",
        choices=[(s, s) for s in ["بانتظار تأكيد الدفع", "جاهزة للصرف",
                                  "مصروفة", "مرتجعة", "ملغاة"]],
        verbose_name="حالة سير العمل")
    notes = models.TextField(blank=True, verbose_name="ملاحظات")

    class Meta(Coded.Meta):
        verbose_name = "فاتورة صيدلية"
        verbose_name_plural = "فواتير الصيدلية"

    def clean(self):
        clean_payment_fields(self)
        validate_invoice(self.total_amount, self.discount, self.paid_amount,
                         self.payment_type, self.insurance_pay_rate,
                         self.insurance_company_id)
        if self.status == "مصروفة" and not self.payment_confirmed:
            raise ValidationError(
                "لا يمكن صرف العلاج قبل تأكيد الدفع")

    def save(self, *args, **kwargs):
        self.clean()
        self.net_amount = max(self.total_amount - self.discount, 0)
        super().save(*args, **kwargs)

    def __str__(self):
        return self.code


class PharmacyInvoiceItem(TimeStamped):
    invoice = models.ForeignKey(PharmacyInvoice, related_name="items",
                                verbose_name="الفاتورة", **CASCADE)
    medicine = models.ForeignKey(Medicine, related_name="invoice_items",
                                 verbose_name="العلاج", **PROTECT)
    barcode = models.CharField(max_length=60, blank=True, verbose_name="الباركود")
    unit = models.CharField(
        max_length=20, default="باكت",
        choices=[(u, u) for u in
                 ("كرتون", "باكت", "شريط", "حبة", "نص حبة")],
        verbose_name="الوحدة")
    quantity = models.DecimalField(verbose_name="الكمية", **MONEY)
    sale_price = models.DecimalField(verbose_name="سعر الوحدة", **MONEY)

    class Meta:
        verbose_name = "بند فاتورة صيدلية"
        verbose_name_plural = "بنود فواتير الصيدلية"

    def clean(self):
        if not self.quantity or self.quantity <= 0:
            raise ValidationError("كمية بند فاتورة الصيدلية يجب أن تكون أكبر من صفر")

    def save(self, *args, **kwargs):
        self.barcode = self.medicine.barcode
        super().save(*args, **kwargs)

    @property
    def line_total(self):
        return self.quantity * self.sale_price

    def __str__(self):
        return f"{self.invoice.code} / {self.medicine.name_ar}"
