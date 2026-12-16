from django.apps import AppConfig


class ServicesConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.services"

    def ready(self):
        # Pharmacy/purchase inventory movement signals (dispatch_uids make
        # this import idempotent).
        from apps import inventory_signals  # noqa: F401
