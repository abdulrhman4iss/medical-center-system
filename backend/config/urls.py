from django.contrib import admin
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.api import ENTITIES, dashboard, make_viewset

router = DefaultRouter()
for endpoint, model in ENTITIES:
    router.register(endpoint, make_viewset(model), basename=endpoint)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/dashboard/", dashboard),
    path("api/", include(router.urls)),
]
