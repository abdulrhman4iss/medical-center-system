"""Shared model helpers — one naming convention across the whole system."""
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

MONEY = dict(max_digits=18, decimal_places=2, default=0,
             validators=[MinValueValidator(Decimal(0))])
PERCENT = dict(max_digits=5, decimal_places=2, default=0,
               validators=[MinValueValidator(Decimal(0)), MaxValueValidator(Decimal(100))])


def normalize_arabic_name(value):
    """Forgive ة/ه, hamza forms, ى/ي, diacritics, tatweel, spacing,
    punctuation and a leading ال (باطنية == باطنيه == الباطنية)."""
    import re
    text = str(value or "").lower()
    text = text.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))
    text = re.sub(r"[ً-ٰٟـ]", "", text)
    text = text.translate(str.maketrans(
        {"إ": "ا", "أ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي",
         "ؤ": "و", "ئ": "ي"}))
    words = re.findall(r"[^\W_]+", text, flags=re.UNICODE)
    return " ".join(w[2:] if len(w) > 3 and w.startswith("ال") else w
                    for w in words)



def validate_invoice(total, discount, paid=None, payment_type=None,
                     insurance_rate=0, insurance_company_id=None, tax=0):
    """Reject (never silently clamp) impossible invoice arithmetic."""
    if discount > total + tax:
        raise ValidationError("الخصم أكبر من إجمالي الفاتورة")
    net = total - discount + tax
    if paid is not None and paid > net:
        raise ValidationError("المدفوع أكبر من صافي الفاتورة")
    if payment_type == "تأمين":
        if not insurance_rate or insurance_rate <= 0:
            raise ValidationError("دفع التأمين يحتاج نسبة تحمل التأمين أكبر من صفر")
        if insurance_company_id is not None and not insurance_company_id:
            raise ValidationError("اختر شركة التأمين لأن نوع الدفع تأمين")
    elif insurance_rate and insurance_rate > 0 and payment_type:
        raise ValidationError("نسبة تحمل التأمين تكون فقط عندما نوع الدفع تأمين")


def clean_payment_fields(obj):
    """Payment-type dependent fields: clear stale values, require the
    insurance trio (company + insured person of that company + card)."""
    if getattr(obj, "payment_type", None) != "تأمين":
        obj.insurance_company = None
        obj.insured_person = None
        obj.insurance_card_number = ""
        obj.insurance_pay_rate = 0
    else:
        if not obj.insurance_company_id:
            raise ValidationError("اختر شركة التأمين لأن نوع الدفع تأمين")
        if not obj.insured_person_id:
            raise ValidationError("اختر المؤمّن عليه لأن نوع الدفع تأمين")
        if not (obj.insurance_card_number or "").strip():
            raise ValidationError("اكتب رقم بطاقة التأمين")
        if obj.insured_person.group.company_id != obj.insurance_company_id:
            raise ValidationError("المؤمّن عليه لا يتبع شركة التأمين المختارة")
    if getattr(obj, "payment_type", None) != "آجل" and hasattr(obj, "customer"):
        obj.customer = None
    # Same rule as the frontend for every document (booking included):
    # an insurance patient share / partial credit payment must name how
    # it was paid (صندوق/محفظة/بنك); with nothing paid, no stale method.
    paid = getattr(obj, "paid_amount", None) or 0
    if obj.payment_type in ("تأمين", "آجل") and paid > 0 \
            and not getattr(obj, "payment_method_id", None):
        raise ValidationError(
            "اختر طريقة دفع حصة المريض (صندوق/محفظة/بنك)"
            if obj.payment_type == "تأمين"
            else "اختر طريقة دفع المبلغ المدفوع جزئيًا")
    if obj.payment_type not in ("نقدًا", "محفظة", "تأمين") and not paid > 0:
        obj.payment_method = None


class TimeStamped(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


def next_code(model, field, prefix):
    import re
    maximum = 0
    for value in model.objects.values_list(field, flat=True):
        match = re.search(r"(\d+)\s*$", str(value or ""))
        if match:
            maximum = max(maximum, int(match.group(1)))
    return f"{prefix}-{maximum + 1:04d}"


class Coded(TimeStamped):
    code = models.CharField(max_length=30, unique=True, blank=True,
                            verbose_name="الرمز")
    is_active = models.BooleanField(default=True, verbose_name="نشط")

    class Meta:
        abstract = True
        ordering = ["code"]

    def save(self, *args, **kwargs):
        if not self.code:
            if self.__class__.__name__ == "FiscalYear" and getattr(self, "name", ""):
                self.code = str(self.name).strip()
            else:
                prefix = self.__class__.__name__[:3].upper()
                self.code = next_code(self.__class__, "code", prefix)
        super().save(*args, **kwargs)
