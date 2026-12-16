"""Shared model helpers — one naming convention across the whole system."""
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

MONEY = dict(max_digits=18, decimal_places=2, default=0,
             validators=[MinValueValidator(Decimal(0))])
PERCENT = dict(max_digits=5, decimal_places=2, default=0,
               validators=[MinValueValidator(Decimal(0)), MaxValueValidator(Decimal(100))])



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
