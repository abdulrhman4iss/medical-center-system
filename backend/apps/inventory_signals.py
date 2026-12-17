"""Automatic inventory movement for pharmacy sales and purchases.

A dispensed pharmacy invoice decrements Medicine.quantity; an active
purchase invoice increments Item.quantity. Editing or deleting a line and
returning/cancelling/deactivating/deleting its invoice reverse exactly the
old effect. Stock never goes negative: validation happens in pre_save /
pre_delete, and ATOMIC_REQUESTS rolls the API write back if applying the
movement fails. Existing rows are not retro-adjusted.
"""
from collections import defaultdict
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import F
from django.db.models.signals import post_delete, post_save, pre_delete, pre_save
from django.dispatch import receiver

from apps.accounting.models import Item, PurchaseInvoice, PurchaseInvoiceItem
from apps.services.models import Medicine, PharmacyInvoice, PharmacyInvoiceItem


def _pharmacy_counted(invoice):
    return bool(invoice and invoice.is_active
                and (invoice.status or "مصروفة").strip() == "مصروفة")


def _purchase_counted(invoice):
    return bool(invoice and invoice.is_active)


# item model -> (parent model, product model, product FK name, sign, counted)
CONFIG = {
    PharmacyInvoiceItem: (PharmacyInvoice, Medicine, "medicine", Decimal(-1),
                          _pharmacy_counted),
    PurchaseInvoiceItem: (PurchaseInvoice, Item, "item", Decimal(1),
                          _purchase_counted),
}
HEADER_CONFIG = {
    PharmacyInvoice: (PharmacyInvoiceItem, Medicine, "medicine", Decimal(-1),
                      _pharmacy_counted),
    PurchaseInvoice: (PurchaseInvoiceItem, Item, "item", Decimal(1),
                      _purchase_counted),
}


def _validate_and_apply(product_model, deltas, apply=False):
    """Check every product first, then optionally apply all deltas."""
    rows = {}
    for product_id, delta in deltas.items():
        if not delta:
            continue
        qs = product_model.objects.filter(pk=product_id)
        if transaction.get_connection().in_atomic_block:
            qs = qs.select_for_update()
        row = qs.first()
        if row is None:
            raise ValidationError("الصنف المرتبط بالمخزون غير موجود")
        if row.quantity + delta < 0:
            if product_model is Medicine and delta < 0:
                raise ValidationError(
                    f"المخزون لا يكفي لصرف «{row.name_ar}»: "
                    f"المتاح {row.quantity} والمطلوب {-delta}")
            raise ValidationError(
                f"لا يمكن إرجاع حركة «{row.name_ar}» لأن المخزون "
                f"سيصبح سالبًا (المتاح {row.quantity}، الإرجاع {-delta})")
        rows[product_id] = delta
    if apply:
        for product_id, delta in rows.items():
            updated = product_model.objects.filter(
                pk=product_id, quantity__gte=-delta if delta < 0 else 0,
            ).update(quantity=F("quantity") + delta)
            if updated != 1:  # stock changed between check and apply
                raise ValidationError(
                    "تغيّر المخزون أثناء الحفظ — حدّث الصفحة وأعد المحاولة")


def _stock_qty(line):
    """Stock effect of a line: pharmacy units convert to packets."""
    if isinstance(line, PharmacyInvoiceItem):
        medicine = Medicine.objects.filter(pk=line.medicine_id).first()
        if medicine is not None:
            return line.quantity * medicine.unit_factor_packets(line.unit)
    return line.quantity


def _item_deltas(instance, old):
    parent_model, product_model, product_field, sign, counted = CONFIG[type(instance)]
    deltas = defaultdict(Decimal)
    if old is not None:
        old_parent = parent_model.objects.filter(pk=old.invoice_id).first()
        if counted(old_parent):
            deltas[getattr(old, f"{product_field}_id")] -= sign * _stock_qty(old)
    new_parent = parent_model.objects.filter(pk=instance.invoice_id).first()
    if counted(new_parent):
        deltas[getattr(instance, f"{product_field}_id")] += sign * _stock_qty(instance)
    return product_model, {k: v for k, v in deltas.items() if v}


@receiver(pre_save, sender=PharmacyInvoiceItem,
          dispatch_uid="inventory_pharmacy_item_pre_save")
@receiver(pre_save, sender=PurchaseInvoiceItem,
          dispatch_uid="inventory_purchase_item_pre_save")
def _item_pre_save(sender, instance, raw=False, **kwargs):
    if raw:
        instance._inventory_product_model = CONFIG[sender][1]
        instance._inventory_deltas = {}
        return
    if not instance.quantity or instance.quantity <= 0:
        raise ValidationError("كمية بند الفاتورة يجب أن تكون أكبر من صفر")
    old = sender.objects.filter(pk=instance.pk).first() if instance.pk else None
    product_model, deltas = _item_deltas(instance, old)
    _validate_and_apply(product_model, deltas)
    instance._inventory_product_model = product_model
    instance._inventory_deltas = deltas


@receiver(post_save, sender=PharmacyInvoiceItem,
          dispatch_uid="inventory_pharmacy_item_post_save")
@receiver(post_save, sender=PurchaseInvoiceItem,
          dispatch_uid="inventory_purchase_item_post_save")
def _item_post_save(sender, instance, raw=False, **kwargs):
    if raw:
        return
    _validate_and_apply(instance._inventory_product_model,
                        instance._inventory_deltas, apply=True)


@receiver(pre_delete, sender=PharmacyInvoiceItem,
          dispatch_uid="inventory_pharmacy_item_pre_delete")
@receiver(pre_delete, sender=PurchaseInvoiceItem,
          dispatch_uid="inventory_purchase_item_pre_delete")
def _item_pre_delete(sender, instance, **kwargs):
    parent_model, product_model, product_field, sign, counted = CONFIG[sender]
    parent = parent_model.objects.filter(pk=instance.invoice_id).first()
    deltas = {}
    if counted(parent):
        deltas[getattr(instance, f"{product_field}_id")] = -sign * _stock_qty(instance)
    _validate_and_apply(product_model, deltas)
    instance._inventory_product_model = product_model
    instance._inventory_deltas = deltas


@receiver(post_delete, sender=PharmacyInvoiceItem,
          dispatch_uid="inventory_pharmacy_item_post_delete")
@receiver(post_delete, sender=PurchaseInvoiceItem,
          dispatch_uid="inventory_purchase_item_post_delete")
def _item_post_delete(sender, instance, **kwargs):
    _validate_and_apply(instance._inventory_product_model,
                        instance._inventory_deltas, apply=True)


def _header_deltas(instance, old):
    item_model, product_model, product_field, sign, counted = \
        HEADER_CONFIG[type(instance)]
    if counted(old) == counted(instance):
        return product_model, {}
    factor = sign if counted(instance) else -sign
    deltas = defaultdict(Decimal)
    for line in item_model.objects.filter(invoice_id=instance.pk):
        deltas[getattr(line, f"{product_field}_id")] += factor * _stock_qty(line)
    return product_model, {k: v for k, v in deltas.items() if v}


@receiver(pre_save, sender=PharmacyInvoice,
          dispatch_uid="inventory_pharmacy_header_pre_save")
@receiver(pre_save, sender=PurchaseInvoice,
          dispatch_uid="inventory_purchase_header_pre_save")
def _header_pre_save(sender, instance, raw=False, **kwargs):
    if raw or not instance.pk:
        instance._inventory_product_model = HEADER_CONFIG[sender][1]
        instance._inventory_deltas = {}
        return
    old = sender.objects.filter(pk=instance.pk).first()
    product_model, deltas = _header_deltas(instance, old)
    _validate_and_apply(product_model, deltas)
    instance._inventory_product_model = product_model
    instance._inventory_deltas = deltas


@receiver(post_save, sender=PharmacyInvoice,
          dispatch_uid="inventory_pharmacy_header_post_save")
@receiver(post_save, sender=PurchaseInvoice,
          dispatch_uid="inventory_purchase_header_post_save")
def _header_post_save(sender, instance, raw=False, **kwargs):
    if raw:
        return
    _validate_and_apply(instance._inventory_product_model,
                        instance._inventory_deltas, apply=True)
