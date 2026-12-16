"""One consistent REST API for every entity: list / add / edit / delete.

Serializers are generated from the models so DB table, Django model,
API fields and frontend pages always share the same names. Foreign keys
also expose a read-only ``<field>_label`` for display in tables.
"""
from django.contrib.auth import get_user_model
from django.db import IntegrityError, models
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import ProtectedError
from rest_framework import filters, mixins, serializers, viewsets
from rest_framework.decorators import api_view
from rest_framework.response import Response

from apps.access.models import AppPermission, UserPermission
from apps.accounting import models as acc
from apps.clinic import models as clinic
from apps.services import models as svc

User = get_user_model()

# endpoint -> model, in general-ledger-first order
ENTITIES = [
    ("chart-accounts", acc.ChartAccount),
    ("currencies", acc.Currency),
    ("fiscal-years", acc.FiscalYear),
    ("account-balances", acc.AccountBalance),
    ("journal-entries", acc.JournalEntry),
    ("journal-lines", acc.JournalLine),
    ("payment-methods", acc.PaymentMethod),
    ("customers", acc.Customer),
    ("insurance-companies", acc.InsuranceCompany),
    ("insurance-groups", acc.InsuranceGroup),
    ("insured-persons", acc.InsuredPerson),
    ("suppliers", acc.Supplier),
    ("branches", acc.Branch),
    ("warehouses", acc.Warehouse),
    ("items", acc.Item),
    ("purchase-invoices", acc.PurchaseInvoice),
    ("purchase-invoice-items", acc.PurchaseInvoiceItem),
    ("users", User),
    ("permissions", AppPermission),
    ("user-permissions", UserPermission),
    ("clinics", clinic.Clinic),
    ("doctors", clinic.Doctor),
    ("patients", clinic.Patient),
    ("bookings", clinic.Booking),
    ("booking-items", clinic.BookingItem),
    ("diagnoses", clinic.Diagnosis),
    ("diagnosis-services", clinic.DiagnosisService),
    ("radiology-services", svc.RadiologyService),
    ("radiology-requests", svc.RadiologyRequest),
    ("radiology-request-items", svc.RadiologyRequestItem),
    ("radiology-results", svc.RadiologyResult),
    ("lab-groups", svc.LabGroup),
    ("lab-tests", svc.LabTest),
    ("lab-requests", svc.LabRequest),
    ("lab-request-items", svc.LabRequestItem),
    ("lab-results", svc.LabResult),
    ("medicine-groups", svc.MedicineGroup),
    ("medicine-categories", svc.MedicineCategory),
    ("medicines", svc.Medicine),
    ("pharmacy-invoices", svc.PharmacyInvoice),
    ("pharmacy-invoice-items", svc.PharmacyInvoiceItem),
]

EXTRA_READONLY = {
    acc.JournalEntry: ["total_debit", "total_credit", "is_balanced"],
    acc.PaymentMethod: ["user_number"],
    acc.PurchaseInvoiceItem: ["line_total"],
    svc.PharmacyInvoiceItem: ["line_total"],
    clinic.BookingItem: ["line_total"],
    svc.RadiologyRequestItem: ["line_total"],
    svc.LabRequestItem: ["line_total"],
}


def make_serializer(model):
    fk_fields = [f for f in model._meta.fields
                 if isinstance(f, (models.ForeignKey, models.OneToOneField))]
    labels = {f"{f.name}_label": serializers.SerializerMethodField()
              for f in fk_fields}

    def make_getter(field_name):
        def getter(self, obj):
            rel = getattr(obj, field_name, None)
            return str(rel) if rel else None
        return getter

    for f in fk_fields:
        labels[f"get_{f.name}_label"] = make_getter(f.name)

    if model is User:
        class UserSerializer(serializers.ModelSerializer):
            password = serializers.CharField(write_only=True, required=False)
            user_number = serializers.IntegerField(source="id", read_only=True)

            class Meta:
                model = User
                fields = ["id", "user_number", "username", "first_name",
                          "last_name", "email", "is_active", "is_staff",
                          "password"]

            def create(self, validated_data):
                password = validated_data.pop("password", None)
                user = User(**validated_data)
                if password:
                    user.set_password(password)
                user.save()
                return user

            def update(self, instance, validated_data):
                password = validated_data.pop("password", None)
                for key, value in validated_data.items():
                    setattr(instance, key, value)
                if password:
                    instance.set_password(password)
                instance.save()
                return instance
        return UserSerializer

    extra = EXTRA_READONLY.get(model, [])
    field_names = [f.name for f in model._meta.fields]
    meta = type("Meta", (), {
        "model": model,
        "fields": field_names + [f"{f.name}_label" for f in fk_fields] + extra,
        "read_only_fields": ["created_at", "updated_at", "level", "code", "barcode", "invoice_no", "entry_number", "reference", "program_name", "net_amount", "remaining_amount"] + extra,
    })
    def validate(self, attrs):
        instance = self.instance or model()
        for key, value in attrs.items():
            setattr(instance, key, value)
        try:
            instance.clean()
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages)
        return attrs
    return type(f"{model.__name__}Serializer",
                (serializers.ModelSerializer,),
                {**labels, "Meta": meta, "validate": validate})


def make_viewset(model):
    search = [f.name for f in model._meta.fields
              if isinstance(f, (models.CharField, models.TextField))]
    def destroy(self, request, *args, **kwargs):
        try:
            return mixins.DestroyModelMixin.destroy(self, request, *args, **kwargs)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=400)
        except (ProtectedError, IntegrityError):
            return Response(
                {"detail": "لا يمكن الحذف: هذا السجل مرتبط بسجلات أخرى. "
                           "عطّله بدل حذفه."}, status=409)

    def create(self, request, *args, **kwargs):
        try:
            return mixins.CreateModelMixin.create(self, request, *args, **kwargs)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=400)
        except IntegrityError:
            return Response(
                {"detail": "قيمة مكررة أو علاقة غير صحيحة — تحقق من البيانات"},
                status=409)

    def update(self, request, *args, **kwargs):
        try:
            return mixins.UpdateModelMixin.update(self, request, *args, **kwargs)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=400)
        except IntegrityError:
            return Response(
                {"detail": "قيمة مكررة أو علاقة غير صحيحة — تحقق من البيانات"},
                status=409)

    return type(f"{model.__name__}ViewSet", (viewsets.ModelViewSet,), {
        "queryset": model.objects.all().order_by("level", "code") if model.__name__ == "ChartAccount" else model.objects.all().order_by("id"),
        "destroy": destroy, "create": create, "update": update,
        "serializer_class": make_serializer(model),
        "filter_backends": [filters.SearchFilter, filters.OrderingFilter],
        "search_fields": search,
    })


@api_view(["GET"])
def dashboard(request):
    data = {endpoint.replace("-", "_"): model.objects.count()
            for endpoint, model in ENTITIES}
    balances = acc.AccountBalance.objects.select_related("currency").all()
    by_cur = {}
    for b in balances:
        cur = by_cur.setdefault(b.currency.code, {"debit": 0, "credit": 0})
        cur["debit"] += float(b.debit); cur["credit"] += float(b.credit)
    data["balances_by_currency"] = by_cur
    data["account_balances"] = balances.count()
    data["chart_accounts"] = acc.ChartAccount.objects.count()
    data["chart_levels"] = (acc.ChartAccount.objects
                            .order_by("-level")
                            .values_list("level", flat=True).first() or 0)
    return Response(data)
