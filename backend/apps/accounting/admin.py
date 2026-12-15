from django.contrib import admin

from apps.accounting import models as acc
from apps.access import models as access
from apps.clinic import models as clinic
from apps.services import models as svc

for module in (acc, access, clinic, svc):
    for name in dir(module):
        model = getattr(module, name)
        try:
            if isinstance(model, type) and hasattr(model, "_meta") \
                    and model._meta.app_label in (
                        "accounting", "access", "clinic", "services"):
                admin.site.register(model)
        except admin.sites.AlreadyRegistered:
            pass
