"""Clinic, doctors, reception/booking, patients, diagnosis."""
from django.db import models

from apps.accounting.models import Customer, InsuredPerson
from apps.common import (MONEY, PERCENT, Coded, TimeStamped,
                         clean_payment_fields, normalize_arabic_name,
                         validate_invoice)

PROTECT = dict(on_delete=models.PROTECT)
CASCADE = dict(on_delete=models.CASCADE)


class Clinic(Coded):
    name_ar = models.CharField(max_length=255, verbose_name="اسم العيادة")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    price = models.DecimalField(verbose_name="سعر الخدمة", **MONEY)

    class Meta(Coded.Meta):
        verbose_name = "عيادة"
        verbose_name_plural = "العيادات"

    def clean(self):
        # Same clinic under another spelling (باطنية/باطنيه) is a duplicate:
        # it would hide the doctors linked to the original record.
        mine = normalize_arabic_name(self.name_ar)
        for other in Clinic.objects.exclude(pk=self.pk):
            if mine and normalize_arabic_name(other.name_ar) == mine:
                from django.core.exceptions import ValidationError
                raise ValidationError(
                    f"توجد عيادة بنفس الاسم «{other.name_ar}» — "
                    "اخترها من القائمة بدل إنشاء عيادة مكررة بكتابة مختلفة")

    def save(self, *args, **kwargs):
        self.clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class Doctor(Coded):
    GENDER = [("ذكر", "ذكر"), ("أنثى", "أنثى")]
    name_ar = models.CharField(max_length=255, verbose_name="اسم الطبيب")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    birth_date = models.DateField(null=True, blank=True, verbose_name="تاريخ الميلاد")
    phone = models.CharField(max_length=40, blank=True, verbose_name="الهاتف")
    gender = models.CharField(max_length=10, choices=GENDER, blank=True,
                              verbose_name="الجنس")
    nationality = models.CharField(max_length=100, blank=True, verbose_name="الجنسية")
    country = models.CharField(max_length=100, blank=True, verbose_name="الدولة")
    address = models.TextField(blank=True, verbose_name="العنوان")
    specialty = models.CharField(max_length=150, blank=True, verbose_name="التخصص")
    email = models.EmailField(blank=True, verbose_name="البريد الإلكتروني")
    qualification = models.CharField(max_length=200, blank=True, verbose_name="المؤهل")
    experience_years = models.PositiveIntegerField(default=0,
                                                   verbose_name="سنوات الخبرة")
    clinic = models.ForeignKey(Clinic, null=True, blank=True,
                               related_name="doctors", verbose_name="العيادة",
                               **PROTECT)

    class Meta(Coded.Meta):
        verbose_name = "طبيب"
        verbose_name_plural = "الأطباء"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class Patient(Coded):
    TYPE = [("فردي", "فردي"), ("عميل", "عميل"), ("تأمين", "تأمين")]
    national_id = models.CharField(max_length=40, blank=True,
                                   verbose_name="رقم الهوية")
    name_ar = models.CharField(max_length=255, verbose_name="اسم المريض")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    birth_date = models.DateField(null=True, blank=True, verbose_name="تاريخ الميلاد")
    address = models.TextField(blank=True, verbose_name="العنوان")
    phone = models.CharField(max_length=40, blank=True, verbose_name="الهاتف")
    blood_type = models.CharField(max_length=10, blank=True, verbose_name="فصيلة الدم")
    height = models.DecimalField(max_digits=5, decimal_places=2, null=True,
                                 blank=True, verbose_name="الطول")
    weight = models.DecimalField(max_digits=5, decimal_places=2, null=True,
                                 blank=True, verbose_name="الوزن")
    health_status = models.TextField(blank=True, verbose_name="الحالة الصحية")
    emergency_phone = models.CharField(max_length=40, blank=True,
                                       verbose_name="هاتف جهة اتصال أخرى")
    emergency_relation = models.CharField(max_length=60, blank=True,
                                          verbose_name="الصلة")
    email = models.EmailField(blank=True, verbose_name="البريد الإلكتروني")
    patient_type = models.CharField(max_length=10, choices=TYPE, default="فردي",
                                    verbose_name="نوع المريض")
    customer = models.ForeignKey(Customer, null=True, blank=True,
                                 related_name="patients", verbose_name="العميل",
                                 **PROTECT)
    insured_person = models.ForeignKey(InsuredPerson, null=True, blank=True,
                                       related_name="patients",
                                       verbose_name="المؤمّن عليه", **PROTECT)
    insurance_card_number = models.CharField(
        max_length=60, blank=True, verbose_name="رقم بطاقة التأمين")

    class Meta(Coded.Meta):
        verbose_name = "مريض"
        verbose_name_plural = "المرضى"
        constraints = [models.UniqueConstraint(
            condition=models.Q(national_id__gt=""), fields=["national_id"],
            name="patient_national_id_unique")]

    def clean(self):
        # One primary file per person; a duplicate splits visit history.
        from django.core.exceptions import ValidationError
        digits = lambda v: "".join(c for c in str(v or "") if c.isdigit())
        nid, phone = digits(self.national_id), digits(self.phone)[-9:]
        name = normalize_arabic_name(self.name_ar)
        for other in Patient.objects.exclude(pk=self.pk):
            by = ("رقم الهوية" if nid and digits(other.national_id) == nid else
                  "الهاتف والاسم" if phone and name and
                  digits(other.phone)[-9:] == phone and
                  normalize_arabic_name(other.name_ar) == name else
                  "الاسم وتاريخ الميلاد" if self.birth_date and name and
                  other.birth_date == self.birth_date and
                  normalize_arabic_name(other.name_ar) == name else "")
            if by:
                raise ValidationError(
                    f"هذا المريض مسجل أصلًا برقمه الأساسي {other.code} "
                    f"«{other.name_ar}» (تطابق {by}) — أضف الزيارة على نفس ملفه")

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class Booking(Coded):
    PAYMENT = [("نقدًا", "نقدًا"), ("آجل", "آجل"), ("تأمين", "تأمين"), ("محفظة", "محفظة")]
    STATUS = [(s, s) for s in
              ["بانتظار تأكيد الدفع", "حجز", "عند الطبيب", "الصيدلية",
               "الأشعة", "المختبر", "بانتظار النتائج", "عودة للطبيب",
               "استكمال", "ملغي"]]
    booking_date = models.DateField(verbose_name="تاريخ الحجز")
    booking_time = models.TimeField(null=True, blank=True, verbose_name="وقت الحجز")
    clinic = models.ForeignKey(Clinic, null=True, blank=True,
                               related_name="bookings", verbose_name="العيادة",
                               **PROTECT)
    doctor = models.ForeignKey(Doctor, null=True, blank=True,
                               related_name="bookings", verbose_name="الطبيب",
                               **PROTECT)
    patient = models.ForeignKey(Patient, related_name="bookings",
                                verbose_name="المريض", **PROTECT)
    customer = models.ForeignKey("accounting.Customer", null=True, blank=True,
                                 related_name="bookings", verbose_name="العميل (آجل)", **PROTECT)
    insurance_company = models.ForeignKey("accounting.InsuranceCompany", null=True, blank=True,
                                          related_name="bookings", verbose_name="شركة التأمين", **PROTECT)
    insured_person = models.ForeignKey("accounting.InsuredPerson", null=True, blank=True,
                                       related_name="bookings", verbose_name="المؤمّن عليه", **PROTECT)
    insurance_card_number = models.CharField(
        max_length=60, blank=True, verbose_name="رقم بطاقة التأمين")
    payment_method = models.ForeignKey("accounting.PaymentMethod", null=True, blank=True,
                                       related_name="bookings", verbose_name="طريقة الدفع", **PROTECT)
    payment_type = models.CharField(max_length=10, choices=PAYMENT, default="نقدًا",
                                    verbose_name="نوع الدفع")
    entry_number = models.PositiveIntegerField(default=1,
                                               verbose_name="رقم الدخول اليومي")
    amount = models.DecimalField(verbose_name="المبلغ", **MONEY)
    discount = models.DecimalField(verbose_name="الخصم", **MONEY)
    insurance_pay_rate = models.DecimalField(
        verbose_name="نسبة دفع التأمين %", **PERCENT)
    net_amount = models.DecimalField(verbose_name="الصافي", **MONEY)
    paid_amount = models.DecimalField(verbose_name="المدفوع", **MONEY)
    payment_confirmed = models.BooleanField(
        default=False, verbose_name="تم تأكيد الدفع")
    status = models.CharField(max_length=30, choices=STATUS,
                              default="بانتظار تأكيد الدفع",
                              verbose_name="حالة سير العمل")
    initial_diagnosis = models.TextField(blank=True, verbose_name="التشخيص الأولي")

    class Meta(Coded.Meta):
        ordering = ["-booking_date", "entry_number"]
        verbose_name = "حجز"
        verbose_name_plural = "الحجوزات"

    def clean(self):
        if self.doctor_id and not self.clinic_id:
            from django.core.exceptions import ValidationError
            raise ValidationError("اختر العيادة أولًا ثم الطبيب المرتبط بها")
        if self.doctor_id and self.clinic_id and \
                self.doctor.clinic_id != self.clinic_id and not (
                    self.doctor.clinic_id and normalize_arabic_name(
                        self.doctor.clinic.name_ar) ==
                    normalize_arabic_name(self.clinic.name_ar)):
            from django.core.exceptions import ValidationError
            raise ValidationError(
                "الطبيب المختار غير مرتبط بهذه العيادة — "
                "اختر طبيبًا من أطباء العيادة")
        clean_payment_fields(self)
        validate_invoice(self.amount, self.discount, self.paid_amount,
                         self.payment_type, self.insurance_pay_rate,
                         self.insurance_company_id)
        if self.status in ("عند الطبيب", "عودة للطبيب") and \
                not self.payment_confirmed:
            from django.core.exceptions import ValidationError
            raise ValidationError(
                "لا يمكن توجيه المريض للطبيب قبل تأكيد الدفع")

    def save(self, *args, **kwargs):
        self.clean()
        if not self.pk:
            last = Booking.objects.filter(
                booking_date=self.booking_date).order_by("-entry_number").first()
            self.entry_number = (last.entry_number if last else 0) + 1
        self.net_amount = max(self.amount - self.discount, 0)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.patient.name_ar}"


class BookingItem(TimeStamped):
    booking = models.ForeignKey(Booking, related_name="items",
                                verbose_name="الحجز", **CASCADE)
    clinic = models.ForeignKey(Clinic, related_name="booking_items",
                               verbose_name="الخدمة / العيادة", **PROTECT)
    quantity = models.DecimalField(verbose_name="الكمية", **MONEY)
    price = models.DecimalField(verbose_name="السعر", **MONEY)

    class Meta:
        verbose_name = "بند حجز"
        verbose_name_plural = "بنود الحجوزات"

    @property
    def line_total(self):
        return self.quantity * self.price

    def __str__(self):
        return f"{self.booking.code} / {self.clinic.name_ar}"


class Diagnosis(Coded):
    booking = models.ForeignKey(Booking, related_name="diagnoses",
                                verbose_name="الحجز", **PROTECT)
    patient = models.ForeignKey(Patient, related_name="diagnoses",
                                verbose_name="المريض", **PROTECT)
    doctor = models.ForeignKey(Doctor, null=True, blank=True,
                               related_name="diagnoses", verbose_name="الطبيب",
                               **PROTECT)
    diagnosis = models.TextField(verbose_name="التشخيص")
    notes = models.TextField(blank=True, verbose_name="ملاحظات")

    class Meta(Coded.Meta):
        verbose_name = "تشخيص"
        verbose_name_plural = "التشخيصات"

    def __str__(self):
        return f"{self.code} - {self.patient.name_ar}"


class DiagnosisService(TimeStamped):
    TYPE = [("فحص", "فحص"), ("علاج", "علاج"), ("أشعة", "أشعة")]
    diagnosis = models.ForeignKey(Diagnosis, related_name="services",
                                  verbose_name="التشخيص", **CASCADE)
    service_name = models.CharField(max_length=200, verbose_name="اسم الخدمة")
    service_type = models.CharField(max_length=10, choices=TYPE, default="فحص",
                                    verbose_name="نوع الخدمة")
    price = models.DecimalField(verbose_name="السعر", **MONEY)

    class Meta:
        verbose_name = "خدمة تشخيص"
        verbose_name_plural = "خدمات التشخيص"

    def __str__(self):
        return f"{self.diagnosis.code} / {self.service_name}"
