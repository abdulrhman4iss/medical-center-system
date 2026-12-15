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


class Coded(TimeStamped):
    code = models.CharField(max_length=30, unique=True, blank=True,
                            verbose_name="الرمز")
    is_active = models.BooleanField(default=True, verbose_name="نشط")

    class Meta:
        abstract = True
        ordering = ["code"]

    def save(self, *args, **kwargs):
        if not self.code:
            prefix = self.__class__.__name__[:3].upper()
            last = (self.__class__.objects.order_by("-id")
                    .values_list("id", flat=True).first() or 0)
            self.code = f"{prefix}-{last + 1:04d}"
        super().save(*args, **kwargs)
