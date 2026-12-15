"""Users & permissions. Login users are Django auth users (users table)."""
from django.conf import settings
from django.db import models

from apps.common import Coded, TimeStamped, next_code


class AppPermission(Coded):
    name = models.CharField(max_length=200, verbose_name="اسم الصلاحية")
    program_name = models.CharField(max_length=100, blank=True,
                                    verbose_name="الاسم البرمجي")
    interface_name = models.CharField(max_length=150, blank=True,
                                      verbose_name="الواجهة")
    parent = models.ForeignKey("self", null=True, blank=True,
                               related_name="children", verbose_name="الأب",
                               on_delete=models.CASCADE)

    class Meta(Coded.Meta):
        verbose_name = "صلاحية"
        verbose_name_plural = "الصلاحيات"

    def save(self, *args, **kwargs):
        if not self.code:
            self.code = next_code(type(self), "code", "APP")
        self.program_name = self.code.lower().replace("-", "_")
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.code} - {self.name}"


class UserPermission(TimeStamped):
    user = models.ForeignKey(settings.AUTH_USER_MODEL,
                             related_name="app_permissions",
                             verbose_name="المستخدم", on_delete=models.CASCADE)
    permission = models.ForeignKey(AppPermission, related_name="user_permissions",
                                   verbose_name="الصلاحية",
                                   on_delete=models.CASCADE)
    can_view = models.BooleanField(default=True, verbose_name="عرض")
    can_add = models.BooleanField(default=False, verbose_name="إضافة")
    can_edit = models.BooleanField(default=False, verbose_name="تعديل")
    can_delete = models.BooleanField(default=False, verbose_name="حذف")

    class Meta:
        constraints = [models.UniqueConstraint(
            fields=["user", "permission"], name="unique_user_permission")]
        verbose_name = "صلاحية مستخدم"
        verbose_name_plural = "صلاحيات المستخدمين"

    def __str__(self):
        return f"{self.user} / {self.permission.name}"
