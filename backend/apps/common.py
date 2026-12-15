"""Shared model helpers — one naming convention across the whole system."""
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

MONEY = dict(max_digits=18, decimal_places=2, default=0,
             validators=[MinValueValidator(0)])
PERCENT = dict(max_digits=5, decimal_places=2, default=0,
               validators=[MinValueValidator(0), MaxValueValidator(100)])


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
