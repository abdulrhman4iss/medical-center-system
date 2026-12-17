"""Accounting & settings: general ledger FIRST, everything links to it."""
from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models

from apps.common import (MONEY, PERCENT, Coded, TimeStamped, next_code,
                         validate_invoice)

PROTECT = dict(on_delete=models.PROTECT)
CASCADE = dict(on_delete=models.CASCADE)


class ChartAccount(TimeStamped):
    """شجرة الدليل المحاسبي — the general-ledger tree."""
    NATURE = [("مدين", "مدين"), ("دائن", "دائن")]
    code = models.CharField(max_length=30, unique=True, blank=True, verbose_name="رقم الحساب")
    name = models.CharField(max_length=255, verbose_name="اسم الحساب")
    parent = models.ForeignKey("self", null=True, blank=True,
                               related_name="children", verbose_name="الحساب الأب",
                               **PROTECT)
    level = models.PositiveSmallIntegerField(default=1, verbose_name="المستوى")
    nature = models.CharField(max_length=10, choices=NATURE, default="مدين",
                              verbose_name="الطبيعة")
    is_active = models.BooleanField(default=True, verbose_name="نشط")

    class Meta:
        ordering = ["code"]
        verbose_name = "حساب"
        verbose_name_plural = "شجرة الحسابات"

    def clean(self):
        if self.parent_id and self.parent.level >= 6:
            raise ValidationError("لا يمكن الإضافة تحت حساب من المستوى السادس — هو آخر مستوى")
        if self.pk and self.parent_id:
            node = self.parent
            while node:
                if node.pk == self.pk:
                    raise ValidationError("لا يمكن أن يكون الحساب أبًا لنفسه أو لأحد فروعه")
                node = node.parent

    def save(self, *args, **kwargs):
        self.clean()
        self.level = self.parent.level + 1 if self.parent else 1
        if not self.code:
            widths = {2: 1, 3: 1, 4: 2, 5: 2, 6: 3}
            if not self.parent:
                roots = [int(c) for c in ChartAccount.objects.filter(
                    parent__isnull=True).values_list("code", flat=True) if str(c).isdigit()]
                self.code = str(max(roots, default=0) + 1)
            else:
                maximum = 0
                for code in ChartAccount.objects.filter(parent=self.parent).values_list("code", flat=True):
                    suffix = str(code)[len(self.parent.code):]
                    if suffix.isdigit():
                        maximum = max(maximum, int(suffix))
                self.code = self.parent.code + str(maximum + 1).zfill(widths.get(self.level, 2))
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name}"


class Currency(Coded):
    name_ar = models.CharField(max_length=100, verbose_name="الاسم بالعربي")
    name_en = models.CharField(max_length=100, blank=True, verbose_name="الاسم بالإنجليزي")
    exchange_rate = models.DecimalField(max_digits=18, decimal_places=6, default=1,
                                        verbose_name="سعر الصرف")

    def clean(self):
        if not self.exchange_rate or self.exchange_rate <= 0:
            raise ValidationError("سعر الصرف يجب أن يكون أكبر من صفر")

    class Meta(Coded.Meta):
        verbose_name = "عملة"
        verbose_name_plural = "العملات"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class FiscalYear(Coded):
    name = models.CharField(max_length=50, verbose_name="السنة المالية")
    start_date = models.DateField(verbose_name="من تاريخ")
    end_date = models.DateField(verbose_name="إلى تاريخ")
    is_closed = models.BooleanField(default=False, verbose_name="مغلقة")

    def clean(self):
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValidationError("تاريخ نهاية السنة المالية قبل بدايتها")
        if self.name and len(str(self.name).strip()) > 30:
            raise ValidationError("اسم السنة المالية أطول من 30 حرفًا")
        clash = FiscalYear.objects.filter(name=self.name)
        if self.pk:
            clash = clash.exclude(pk=self.pk)
        if self.name and clash.exists():
            raise ValidationError("السنة المالية مسجلة من قبل")

    class Meta(Coded.Meta):
        verbose_name = "سنة مالية"
        verbose_name_plural = "السنوات المالية"

    def __str__(self):
        return self.name


class AccountBalance(TimeStamped):
    """أرصدة الحسابات بالعملات — debit/credit per account, year, currency."""
    account = models.ForeignKey(ChartAccount, related_name="balances",
                                verbose_name="الحساب", **PROTECT)
    fiscal_year = models.ForeignKey(FiscalYear, related_name="balances",
                                    verbose_name="السنة المالية", **PROTECT)
    currency = models.ForeignKey(Currency, related_name="balances",
                                 verbose_name="العملة", **PROTECT)
    debit = models.DecimalField(verbose_name="مدين", **MONEY)
    credit = models.DecimalField(verbose_name="دائن", **MONEY)
    note = models.CharField(max_length=255, blank=True, verbose_name="ملاحظة")

    class Meta:
        ordering = ["account__code"]
        constraints = [models.UniqueConstraint(
            fields=["account", "fiscal_year", "currency"],
            name="unique_balance_account_year_currency")]
        verbose_name = "رصيد حساب"
        verbose_name_plural = "أرصدة الحسابات"

    def clean(self):
        if self.account_id and self.account.level != 6:
            raise ValidationError("الأرصدة تُدخل فقط على حسابات المستوى السادس (الحسابات الفرعية الأخيرة)")
        if bool(self.debit) == bool(self.credit):
            raise ValidationError("اكتب الرصيد مدينًا أو دائنًا فقط، ولا تتركهما صفرًا معًا.")

    def __str__(self):
        return f"{self.account} / {self.currency.code}"


class JournalEntry(Coded):
    entry_date = models.DateField(verbose_name="تاريخ القيد")
    description = models.TextField(blank=True, verbose_name="البيان")
    reference = models.CharField(max_length=100, blank=True, verbose_name="المرجع")
    currency = models.ForeignKey(Currency, null=True, blank=True,
                                 related_name="journal_entries",
                                 verbose_name="العملة", **PROTECT)
    source_type = models.CharField(max_length=50, default="يدوي",
                                   verbose_name="نوع المصدر")
    source_id = models.BigIntegerField(null=True, blank=True,
                                       verbose_name="رقم المصدر")
    is_posted = models.BooleanField(default=False, verbose_name="مرحّل")

    class Meta(Coded.Meta):
        verbose_name = "قيد محاسبي"
        verbose_name_plural = "القيود المحاسبية"

    def clean(self):
        if self.is_posted and self.pk:
            lines = list(self.lines.all())
            debit = sum(line.debit for line in lines)
            credit = sum(line.credit for line in lines)
            if len(lines) < 2 or debit <= 0 or debit != credit:
                raise ValidationError("لا يُرحّل قيد غير متوازن أو بلا سطرين على الأقل")
        if self.is_posted and not self.pk:
            raise ValidationError("أنشئ القيد بسطوره أولًا ثم رحّله بعد توازنه")

    def save(self, *args, **kwargs):
        self.clean()
        if not self.code:
            self.code = next_code(type(self), "code", "JOU")
        self.reference = self.code
        super().save(*args, **kwargs)

    @property
    def total_debit(self):
        return sum(line.debit for line in self.lines.all())

    @property
    def total_credit(self):
        return sum(line.credit for line in self.lines.all())

    @property
    def is_balanced(self):
        return self.total_debit > 0 and self.total_debit == self.total_credit

    def __str__(self):
        return f"{self.code} - {self.entry_date}"


class JournalLine(TimeStamped):
    entry = models.ForeignKey(JournalEntry, related_name="lines",
                              verbose_name="القيد", **CASCADE)
    account = models.ForeignKey(ChartAccount, related_name="journal_lines",
                                verbose_name="الحساب", **PROTECT)
    debit = models.DecimalField(verbose_name="مدين", **MONEY)
    credit = models.DecimalField(verbose_name="دائن", **MONEY)
    note = models.CharField(max_length=255, blank=True, verbose_name="ملاحظة")

    class Meta:
        verbose_name = "سطر قيد"
        verbose_name_plural = "سطور القيود"

    def clean(self):
        if self.account_id and self.account.level != 6:
            raise ValidationError("سطور القيود تُدخل فقط على حسابات المستوى السادس.")
        if bool(self.debit) == bool(self.credit):
            raise ValidationError("السطر إما مدين أو دائن فقط، ولا يتركان صفرًا معًا.")

    def __str__(self):
        return f"{self.entry.code} / {self.account}"


class PaymentMethod(Coded):
    """طريقة الدفع: صندوق / جوالي محفظة / بنك الكريمي + رقم المستخدم."""
    TYPE = [("صندوق", "صندوق"), ("محفظة", "محفظة"), ("بنك", "بنك")]
    name = models.CharField(max_length=150, verbose_name="اسم الحساب")
    method_type = models.CharField(max_length=20, choices=TYPE, default="صندوق",
                                   verbose_name="نوع الحساب")
    account = models.ForeignKey(ChartAccount, null=True, blank=True,
                                related_name="payment_methods",
                                verbose_name="حساب الأستاذ العام", **PROTECT)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True,
                             related_name="payment_methods",
                             verbose_name="المستخدم", **PROTECT)

    class Meta(Coded.Meta):
        verbose_name = "طريقة دفع"
        verbose_name_plural = "طرق الدفع"

    @property
    def user_number(self):
        return self.user_id

    def __str__(self):
        return f"{self.code} - {self.name}"


class Customer(Coded):
    name_ar = models.CharField(max_length=255, verbose_name="اسم العميل بالعربي")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    commercial_name = models.CharField(max_length=255, blank=True, verbose_name="الاسم التجاري")
    phone = models.CharField(max_length=40, blank=True, verbose_name="الهاتف")
    email = models.EmailField(blank=True, verbose_name="البريد الإلكتروني")
    address = models.TextField(blank=True, verbose_name="العنوان")
    account = models.OneToOneField(ChartAccount, related_name="customer",
                                   verbose_name="حساب الأستاذ العام", **PROTECT)
    credit_allowance_rate = models.DecimalField(
        verbose_name="نسبة التسميح الائتماني %", **PERCENT)
    credit_limit = models.DecimalField(verbose_name="الحد الائتماني", **MONEY)

    class Meta(Coded.Meta):
        verbose_name = "عميل"
        verbose_name_plural = "العملاء"

    def save(self, *args, **kwargs):
        if self.account_id:
            self.code = self.account.code
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class InsuranceCompany(Coded):
    """رمز شركة التأمين تلقائي من حساب الأستاذ العام المرتبط."""
    name_ar = models.CharField(max_length=255, verbose_name="اسم شركة التأمين")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    commercial_name = models.CharField(max_length=255, blank=True, verbose_name="الاسم التجاري")
    phone = models.CharField(max_length=40, blank=True, verbose_name="الهاتف")
    email = models.EmailField(blank=True, verbose_name="البريد الإلكتروني")
    address = models.TextField(blank=True, verbose_name="العنوان")
    account = models.OneToOneField(ChartAccount, related_name="insurance_company",
                                   verbose_name="رقم الحساب (الأستاذ العام)", **PROTECT)
    interest_rate = models.DecimalField(verbose_name="نسبة الفائدة %", **PERCENT)
    credit_allowance_rate = models.DecimalField(
        verbose_name="نسبة التسميح الائتماني %", **PERCENT)
    credit_limit = models.DecimalField(verbose_name="الحد الائتماني", **MONEY)

    class Meta(Coded.Meta):
        verbose_name = "شركة تأمين"
        verbose_name_plural = "شركات التأمين"

    def save(self, *args, **kwargs):
        if self.account_id:
            self.code = self.account.code
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class InsuranceGroup(Coded):
    company = models.ForeignKey(InsuranceCompany, related_name="groups",
                                verbose_name="شركة التأمين", **CASCADE)
    name = models.CharField(max_length=255, verbose_name="اسم جهة التأمين")
    credit_allowance_rate = models.DecimalField(
        verbose_name="نسبة التسميح الائتماني %", **PERCENT)
    credit_limit = models.DecimalField(verbose_name="الحد الائتماني", **MONEY)

    class Meta(Coded.Meta):
        verbose_name = "مجموعة مؤمّنين"
        verbose_name_plural = "مجموعات المؤمّنين"

    def __str__(self):
        return f"{self.code} - {self.name}"


class InsuredPerson(Coded):
    RELATION = [(r, r) for r in
                ["موظف", "زوجة", "ابن", "ابنة", "أب", "أم", "أخرى"]]
    group = models.ForeignKey(InsuranceGroup, related_name="persons",
                              verbose_name="جهة التأمين", **CASCADE)
    name = models.CharField(max_length=255, verbose_name="اسم المؤمّن عليه")
    card_number = models.CharField(max_length=60, blank=True,
                                   verbose_name="رقم بطاقة التأمين")
    account = models.ForeignKey(ChartAccount, null=True, blank=True,
                                related_name="insured_persons",
                                verbose_name="حسابه في الأستاذ العام", **PROTECT)
    insurance_rate = models.DecimalField(verbose_name="نسبة التأمين %", **PERCENT)
    company_rate = models.DecimalField(verbose_name="نسبة الشركة %", **PERCENT)
    relation = models.CharField(max_length=20, choices=RELATION, default="موظف",
                                verbose_name="الصلة")
    credit_allowance_rate = models.DecimalField(
        verbose_name="نسبة التسميح الائتماني %", **PERCENT)
    credit_limit = models.DecimalField(verbose_name="الحد الائتماني", **MONEY)
    phone = models.CharField(max_length=40, blank=True, verbose_name="الهاتف")

    def clean(self):
        if (self.insurance_rate or 0) + (self.company_rate or 0) > 100:
            raise ValidationError("مجموع نسبة التأمين ونسبة الشركة أكبر من 100%")

    class Meta(Coded.Meta):
        verbose_name = "مؤمّن عليه"
        verbose_name_plural = "المؤمّن عليهم"

    def __str__(self):
        return f"{self.code} - {self.name}"


class Supplier(Coded):
    name_ar = models.CharField(max_length=255, verbose_name="اسم المورد")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    commercial_name = models.CharField(max_length=255, blank=True, verbose_name="الاسم التجاري")
    phone = models.CharField(max_length=40, blank=True, verbose_name="الهاتف")
    email = models.EmailField(blank=True, verbose_name="البريد الإلكتروني")
    address = models.TextField(blank=True, verbose_name="العنوان")
    account = models.ForeignKey(ChartAccount, null=True, blank=True,
                                related_name="suppliers",
                                verbose_name="حساب الأستاذ العام", **PROTECT)
    credit_allowance_rate = models.DecimalField(
        verbose_name="نسبة التسميح الائتماني %", **PERCENT)
    credit_limit = models.DecimalField(verbose_name="الحد الائتماني", **MONEY)

    class Meta(Coded.Meta):
        verbose_name = "مورد"
        verbose_name_plural = "الموردون"

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class Branch(Coded):
    name = models.CharField(max_length=255, verbose_name="اسم الفرع")
    address = models.TextField(blank=True, verbose_name="العنوان")
    phone = models.CharField(max_length=40, blank=True, verbose_name="الهاتف")
    account = models.ForeignKey(ChartAccount, null=True, blank=True,
                                related_name="branches",
                                verbose_name="حساب الأستاذ العام", **PROTECT)

    class Meta(Coded.Meta):
        verbose_name = "فرع"
        verbose_name_plural = "الفروع"

    def __str__(self):
        return f"{self.code} - {self.name}"


class Warehouse(Coded):
    TYPE = [(t, t) for t in ["العيادة", "الصيدلية", "المختبر", "الأشعة", "عام"]]
    branch = models.ForeignKey(Branch, related_name="warehouses",
                               verbose_name="الفرع", **CASCADE)
    name = models.CharField(max_length=255, verbose_name="اسم المخزن")
    warehouse_type = models.CharField(max_length=20, choices=TYPE, default="عام",
                                      verbose_name="النوع")

    class Meta(Coded.Meta):
        verbose_name = "مخزن"
        verbose_name_plural = "المخازن"

    def __str__(self):
        return f"{self.code} - {self.name}"


class Item(Coded):
    barcode = models.CharField(max_length=60, unique=True, blank=True,
                               verbose_name="الباركود")
    name_ar = models.CharField(max_length=255, verbose_name="اسم الصنف")
    name_en = models.CharField(max_length=255, blank=True, verbose_name="الاسم بالإنجليزي")
    category = models.CharField(max_length=80, blank=True, verbose_name="التصنيف")
    smallest_unit = models.CharField(max_length=50, default="حبة",
                                     verbose_name="أصغر وحدة")
    unit_name = models.CharField(max_length=50, default="علبة", verbose_name="الوحدة")
    unit_contains = models.PositiveIntegerField(default=1, verbose_name="تحتوي على")
    purchase_price = models.DecimalField(verbose_name="سعر الشراء", **MONEY)
    sale_price = models.DecimalField(verbose_name="سعر البيع", **MONEY)
    quantity = models.DecimalField(verbose_name="الكمية", **MONEY)
    warehouse = models.ForeignKey(Warehouse, null=True, blank=True,
                                  related_name="items", verbose_name="المخزن",
                                  **PROTECT)
    supplier = models.ForeignKey(Supplier, null=True, blank=True,
                                 related_name="items", verbose_name="المورد",
                                 **PROTECT)

    class Meta(Coded.Meta):
        verbose_name = "صنف"
        verbose_name_plural = "الأصناف"

    def save(self, *args, **kwargs):
        if not self.barcode:
            self.barcode = next_code(type(self), "barcode", "BC")
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name_ar}"


class PurchaseInvoice(Coded):
    PAYMENT = [("نقدًا", "نقدًا"), ("آجل", "آجل")]
    invoice_no = models.CharField(max_length=60, blank=True, verbose_name="رقم الفاتورة")
    invoice_date = models.DateField(verbose_name="تاريخ الفاتورة")
    payment_type = models.CharField(max_length=10, choices=PAYMENT, default="نقدًا",
                                    verbose_name="نوع الدفع")
    payment_method = models.ForeignKey(PaymentMethod, null=True, blank=True,
                                       related_name="purchase_invoices",
                                       verbose_name="طريقة الدفع", **PROTECT)
    supplier = models.ForeignKey(Supplier, related_name="purchase_invoices",
                                 verbose_name="المورد", **PROTECT)
    branch = models.ForeignKey(Branch, null=True, blank=True,
                               related_name="purchase_invoices",
                               verbose_name="الفرع", **PROTECT)
    warehouse = models.ForeignKey(Warehouse, null=True, blank=True,
                                  related_name="purchase_invoices",
                                  verbose_name="المخزن", **PROTECT)
    currency = models.ForeignKey(Currency, null=True, blank=True,
                                 related_name="purchase_invoices",
                                 verbose_name="العملة", **PROTECT)
    discount = models.DecimalField(verbose_name="الخصم", **MONEY)
    tax = models.DecimalField(verbose_name="الضريبة", **MONEY)
    total_amount = models.DecimalField(verbose_name="الإجمالي", **MONEY)
    net_amount = models.DecimalField(verbose_name="الصافي", **MONEY)
    paid_amount = models.DecimalField(verbose_name="المدفوع", **MONEY)
    notes = models.TextField(blank=True, verbose_name="ملاحظات")

    class Meta(Coded.Meta):
        verbose_name = "فاتورة شراء"
        verbose_name_plural = "فواتير الشراء"

    def save(self, *args, **kwargs):
        if not self.code:
            self.code = next_code(type(self), "code", "PUR")
        self.invoice_no = self.code
        self.net_amount = max(self.total_amount - self.discount + self.tax, 0)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.supplier.name_ar}"


class PurchaseInvoiceItem(TimeStamped):
    invoice = models.ForeignKey(PurchaseInvoice, related_name="items",
                                verbose_name="الفاتورة", **CASCADE)
    item = models.ForeignKey(Item, related_name="purchase_items",
                             verbose_name="الصنف", **PROTECT)
    quantity = models.DecimalField(verbose_name="الكمية", **MONEY)
    purchase_price = models.DecimalField(verbose_name="سعر الشراء", **MONEY)
    sale_price = models.DecimalField(verbose_name="سعر البيع", **MONEY)
    tax = models.DecimalField(verbose_name="الضريبة", **MONEY)

    class Meta:
        verbose_name = "بند فاتورة شراء"
        verbose_name_plural = "بنود فواتير الشراء"

    def clean(self):
        if not self.quantity or self.quantity <= 0:
            raise ValidationError("كمية بند فاتورة الشراء يجب أن تكون أكبر من صفر")

    @property
    def line_total(self):
        return self.quantity * self.purchase_price

    def __str__(self):
        return f"{self.invoice.code} / {self.item.name_ar}"
