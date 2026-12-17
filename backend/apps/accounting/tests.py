"""Smoke tests for the assigned scope, general ledger first."""
from django.contrib.auth import get_user_model
from django.core.management import call_command
from rest_framework.test import APITestCase

from apps.accounting.models import ChartAccount, Currency, PaymentMethod


class AssignedScopeTests(APITestCase):
    @classmethod
    def setUpTestData(cls):
        call_command("seed_initial_data")
        call_command("seed_initial_data")  # idempotent: no duplicates

    def test_seed_chart_and_payment_methods(self):
        self.assertEqual(ChartAccount.objects.count(), 99)  # 95 + level-6 balance leaves chain
        self.assertEqual(
            list(PaymentMethod.objects.order_by("code")
                 .values_list("name", flat=True)),
            ["صندوق", "جوالي", "بنك الكريمي"])
        self.assertTrue(Currency.objects.filter(code="YER").exists())

    def test_chart_add_and_edit(self):
        parent = ChartAccount.objects.get(code="12201")
        res = self.client.post("/api/chart-accounts/", {
            "code": "MANUAL", "name": "بنك الكريمي", "parent": parent.id,
            "nature": "مدين"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(res.data["level"], parent.level + 1)
        self.assertEqual(res.data["code"], "1220102")  # auto under parent, manual ignored
        res = self.client.patch(f"/api/chart-accounts/{res.data['id']}/",
                                {"name": "بنك الكريمي - رئيسي"}, format="json")
        self.assertEqual(res.status_code, 200, res.content)

    def test_balance_per_currency_and_validation(self):
        account = ChartAccount.objects.get(code="2220101001")  # level 6, no seed balance
        year = self.client.get("/api/fiscal-years/").data["results"][0]
        yer = Currency.objects.get(code="YER")
        usd = Currency.objects.get(code="USD")
        for currency, debit in [(yer, "1000"), (usd, "50")]:
            res = self.client.post("/api/account-balances/", {
                "account": account.id, "fiscal_year": year["id"],
                "currency": currency.id, "debit": debit, "credit": "0"},
                format="json")
            self.assertEqual(res.status_code, 201, res.content)
        bad = self.client.post("/api/account-balances/", {
            "account": account.id, "fiscal_year": year["id"],
            "currency": yer.id, "debit": "5", "credit": "5"}, format="json")
        self.assertEqual(bad.status_code, 400)
        level5 = ChartAccount.objects.get(code="1210101")
        bad_level = self.client.post("/api/account-balances/", {
            "account": level5.id, "fiscal_year": year["id"],
            "currency": yer.id, "debit": "5", "credit": "0"}, format="json")
        self.assertEqual(bad_level.status_code, 400)  # level 6 only

    def test_payment_method_with_user_number(self):
        user = get_user_model().objects.create_user("cashier1")
        method = PaymentMethod.objects.get(code="1")
        res = self.client.patch(f"/api/payment-methods/{method.id}/",
                                {"user": user.id}, format="json")
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.data["user_number"], user.id)

    def test_insurance_chain_and_customer(self):
        leaf = ChartAccount.objects.create(
            code="2220101009", name="شركة تأمين اختبار",
            parent=ChartAccount.objects.get(code="2220101"), nature="دائن")
        res = self.client.post("/api/insurance-companies/", {
            "name_ar": "شركة تأمين اختبار", "account": leaf.id,
            "interest_rate": "5", "credit_allowance_rate": "10",
            "credit_limit": "5000000"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(res.data["code"], "2220101009")  # auto from GL
        company_id = res.data["id"]
        res = self.client.post("/api/insurance-groups/", {
            "company": company_id, "name": "البنك اليمني"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        group_id = res.data["id"]
        res = self.client.post("/api/insured-persons/", {
            "group": group_id, "name": "موظف اختبار", "relation": "موظف",
            "insurance_rate": "80", "company_rate": "20",
            "credit_allowance_rate": "10"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)

        cust_account = ChartAccount.objects.create(
            code="1250104", name="عميل اختبار",
            parent=ChartAccount.objects.get(code="12501"), nature="مدين")
        res = self.client.post("/api/customers/", {
            "name_ar": "عميل اختبار", "account": cust_account.id,
            "credit_allowance_rate": "5", "credit_limit": "50000"},
            format="json")
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(res.data["code"], "1250104")

    def test_auto_codes_and_numbers(self):
        item = self.client.post("/api/items/", {
            "code": "MANUAL", "barcode": "MANUAL", "name_ar": "صنف اختبار"},
            format="json")
        self.assertEqual(item.status_code, 201, item.content)
        self.assertNotEqual(item.data["code"], "MANUAL")
        self.assertTrue(item.data["barcode"].startswith("BC-"))
        supplier = self.client.post("/api/suppliers/", {"name_ar": "مورد اختبار"}, format="json")
        invoice = self.client.post("/api/purchase-invoices/", {
            "invoice_no": "MANUAL", "invoice_date": "2026-01-02",
            "supplier": supplier.data["id"]}, format="json")
        self.assertEqual(invoice.status_code, 201, invoice.content)
        self.assertEqual(invoice.data["invoice_no"], invoice.data["code"])
        journal = self.client.post("/api/journal-entries/", {
            "entry_date": "2026-01-02", "reference": "MANUAL"}, format="json")
        self.assertEqual(journal.data["reference"], journal.data["code"])
        permission = self.client.post("/api/permissions/", {
            "name": "صلاحية اختبار", "program_name": "manual"}, format="json")
        self.assertNotEqual(permission.data["program_name"], "manual")
        patient = self.client.post("/api/patients/", {"name_ar": "مريض اختبار"}, format="json")
        booking = self.client.post("/api/bookings/", {
            "booking_date": "2026-01-02", "patient": patient.data["id"],
            "entry_number": 999, "amount": "1000", "discount": "100",
            "net_amount": "1"}, format="json")
        self.assertEqual(booking.status_code, 201, booking.content)
        self.assertEqual(booking.data["entry_number"], 1)
        self.assertEqual(str(booking.data["net_amount"]), "900.00")

    def test_dashboard(self):
        res = self.client.get("/api/dashboard/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["chart_accounts"], 99)

    def test_edge_case_validation_loop(self):
        # Impossible invoice arithmetic is rejected, never clamped.
        patient = self.client.post("/api/patients/", {"name_ar": "مريض حدود"},
                                   format="json")
        bad = self.client.post("/api/bookings/", {
            "booking_date": "2026-01-03", "patient": patient.data["id"],
            "amount": "100", "discount": "150", "paid_amount": "999",
            "payment_type": "تأمين"}, format="json")
        self.assertEqual(bad.status_code, 400, bad.content)
        # Exchange rate must be positive; fiscal year dates ordered/unique.
        cur = self.client.post("/api/currencies/", {
            "name_ar": "عملة حدود", "exchange_rate": "-5"}, format="json")
        self.assertEqual(cur.status_code, 400, cur.content)
        fy = self.client.post("/api/fiscal-years/", {
            "name": "2026", "start_date": "2026-12-31",
            "end_date": "2026-01-01"}, format="json")
        self.assertEqual(fy.status_code, 400, fy.content)
        # A journal cannot be created already-posted without balanced lines.
        je = self.client.post("/api/journal-entries/", {
            "entry_date": "2026-01-03", "is_posted": True}, format="json")
        self.assertEqual(je.status_code, 400, je.content)
        # Pharmacy payer fields persist through Django (schema parity).
        inv = self.client.post("/api/pharmacy-invoices/", {
            "invoice_date": "2026-01-03", "patient": patient.data["id"],
            "total_amount": "500", "discount": "0", "paid_amount": "500",
            "status": "مصروفة", "payment_confirmed": True, "notes": "حدود"}, format="json")
        self.assertEqual(inv.status_code, 201, inv.content)
        self.assertEqual(str(inv.data["paid_amount"]), "500.00")
        self.assertEqual(inv.data["notes"], "حدود")

    def test_inventory_movement_pharmacy_and_purchase(self):
        from decimal import Decimal

        from apps.accounting.models import Item, PurchaseInvoice
        from apps.services.models import Medicine, PharmacyInvoice

        supplier = self.client.post(
            "/api/suppliers/", {"name_ar": "مورد مخزون"}, format="json").data
        item = self.client.post("/api/items/", {
            "name_ar": "صنف مخزون", "quantity": "10",
            "purchase_price": "100", "sale_price": "150"}, format="json").data
        item2 = self.client.post("/api/items/", {
            "name_ar": "صنف مخزون ٢", "quantity": "1",
            "purchase_price": "100", "sale_price": "150"}, format="json").data
        purchase = self.client.post("/api/purchase-invoices/", {
            "invoice_date": "2026-01-04", "supplier": supplier["id"]},
            format="json").data
        line = self.client.post("/api/purchase-invoice-items/", {
            "invoice": purchase["id"], "item": item["id"], "quantity": "5",
            "purchase_price": "100", "sale_price": "150"}, format="json")
        self.assertEqual(line.status_code, 201, line.content)
        self.assertEqual(Item.objects.get(pk=item["id"]).quantity, Decimal("15"))
        line = self.client.patch(
            f"/api/purchase-invoice-items/{line.data['id']}/",
            {"quantity": "8"}, format="json")
        self.assertEqual(line.status_code, 200, line.content)
        self.assertEqual(Item.objects.get(pk=item["id"]).quantity, Decimal("18"))
        # Moving the line to another item restores the first, adds to second.
        line = self.client.patch(
            f"/api/purchase-invoice-items/{line.data['id']}/",
            {"item": item2["id"], "quantity": "2"}, format="json")
        self.assertEqual(line.status_code, 200, line.content)
        self.assertEqual(Item.objects.get(pk=item["id"]).quantity, Decimal("10"))
        self.assertEqual(Item.objects.get(pk=item2["id"]).quantity, Decimal("3"))
        # Deactivate/reactivate, then deleting the invoice cascades safely.
        self.client.patch(f"/api/purchase-invoices/{purchase['id']}/",
                          {"is_active": False}, format="json")
        self.assertEqual(Item.objects.get(pk=item2["id"]).quantity, Decimal("1"))
        self.client.patch(f"/api/purchase-invoices/{purchase['id']}/",
                          {"is_active": True}, format="json")
        self.assertEqual(Item.objects.get(pk=item2["id"]).quantity, Decimal("3"))
        res = self.client.delete(f"/api/purchase-invoices/{purchase['id']}/")
        self.assertEqual(res.status_code, 204, res.content)
        self.assertEqual(Item.objects.get(pk=item2["id"]).quantity, Decimal("1"))
        self.assertFalse(PurchaseInvoice.objects.filter(pk=purchase["id"]).exists())

        medicine = self.client.post("/api/medicines/", {
            "name_ar": "علاج مخزون", "quantity": "20",
            "purchase_price": "500", "sale_price": "750"}, format="json").data
        invoice = self.client.post("/api/pharmacy-invoices/", {
            "invoice_date": "2026-01-04", "total_amount": "2250",
            "discount": "0", "paid_amount": "2250", "status": "مصروفة", "payment_confirmed": True},
            format="json").data
        sale = self.client.post("/api/pharmacy-invoice-items/", {
            "invoice": invoice["id"], "medicine": medicine["id"],
            "quantity": "3", "sale_price": "750"}, format="json")
        self.assertEqual(sale.status_code, 201, sale.content)
        self.assertEqual(
            Medicine.objects.get(pk=medicine["id"]).quantity, Decimal("17"))
        sale = self.client.patch(
            f"/api/pharmacy-invoice-items/{sale.data['id']}/",
            {"quantity": "5"}, format="json")
        self.assertEqual(sale.status_code, 200, sale.content)
        self.assertEqual(
            Medicine.objects.get(pk=medicine["id"]).quantity, Decimal("15"))
        # Returned restores; dispensing again deducts; delete restores.
        self.client.patch(f"/api/pharmacy-invoices/{invoice['id']}/",
                          {"status": "مرتجعة"}, format="json")
        self.assertEqual(
            Medicine.objects.get(pk=medicine["id"]).quantity, Decimal("20"))
        self.client.patch(f"/api/pharmacy-invoices/{invoice['id']}/",
                          {"status": "مصروفة"}, format="json")
        self.assertEqual(
            Medicine.objects.get(pk=medicine["id"]).quantity, Decimal("15"))
        # Oversell is rejected and changes neither stock nor lines.
        bad = self.client.post("/api/pharmacy-invoice-items/", {
            "invoice": invoice["id"], "medicine": medicine["id"],
            "quantity": "16", "sale_price": "750"}, format="json")
        self.assertEqual(bad.status_code, 400, bad.content)
        self.assertEqual(
            Medicine.objects.get(pk=medicine["id"]).quantity, Decimal("15"))
        res = self.client.delete(f"/api/pharmacy-invoices/{invoice['id']}/")
        self.assertEqual(res.status_code, 204, res.content)
        self.assertEqual(
            Medicine.objects.get(pk=medicine["id"]).quantity, Decimal("20"))
        self.assertFalse(PharmacyInvoice.objects.filter(pk=invoice["id"]).exists())

    def test_medicine_packaging_units_pricing_and_stock(self):
        from decimal import Decimal

        from apps.services.models import Medicine

        # كرتون 10 باكت، الباكت شريطين، الشريط 10 حبات، الباكت بـ750
        medicine = self.client.post("/api/medicines/", {
            "name_ar": "علاج وحدات", "quantity": "20",
            "packets_per_carton": 10, "strips_per_packet": 2,
            "pills_per_strip": 10,
            "purchase_price": "500", "sale_price": "750"}, format="json")
        self.assertEqual(medicine.status_code, 201, medicine.content)
        med = Medicine.objects.get(pk=medicine.data["id"])
        self.assertEqual(med.unit_price("كرتون"), Decimal("7500.00"))
        self.assertEqual(med.unit_price("شريط"), Decimal("375.00"))
        self.assertEqual(med.unit_price("حبة"), Decimal("37.50"))
        self.assertEqual(med.unit_price("نص حبة"), Decimal("18.75"))

        invoice = self.client.post("/api/pharmacy-invoices/", {
            "invoice_date": "2026-01-05", "total_amount": "56.25",
            "discount": "0", "paid_amount": "56.25", "status": "مصروفة", "payment_confirmed": True},
            format="json").data
        # One pill + one half pill: stock drops by 1.5/20 packet.
        for unit, price in [("حبة", "37.50"), ("نص حبة", "18.75")]:
            sale = self.client.post("/api/pharmacy-invoice-items/", {
                "invoice": invoice["id"], "medicine": med.id,
                "unit": unit, "quantity": "1", "sale_price": price},
                format="json")
            self.assertEqual(sale.status_code, 201, sale.content)
            self.assertEqual(sale.data["unit"], unit)
        med.refresh_from_db()
        self.assertEqual(med.quantity, Decimal("19.9250"))
        # One carton deducts 10 packets; deleting the invoice restores all.
        sale = self.client.post("/api/pharmacy-invoice-items/", {
            "invoice": invoice["id"], "medicine": med.id,
            "unit": "كرتون", "quantity": "1", "sale_price": "7500"},
            format="json")
        self.assertEqual(sale.status_code, 201, sale.content)
        med.refresh_from_db()
        self.assertEqual(med.quantity, Decimal("9.9250"))
        res = self.client.delete(f"/api/pharmacy-invoices/{invoice['id']}/")
        self.assertEqual(res.status_code, 204, res.content)
        med.refresh_from_db()
        self.assertEqual(med.quantity, Decimal("20.0000"))

    def test_connected_workflow_payment_gates(self):
        patient = self.client.post("/api/patients/", {"name_ar": "مريض سير عمل"},
                                   format="json").data
        booking = self.client.post("/api/bookings/", {
            "booking_date": "2026-01-06", "patient": patient["id"],
            "amount": "5000", "discount": "0", "paid_amount": "0"},
            format="json")
        self.assertEqual(booking.status_code, 201, booking.content)
        self.assertEqual(booking.data["status"], "بانتظار تأكيد الدفع")
        bad = self.client.patch(
            f"/api/bookings/{booking.data['id']}/",
            {"status": "عند الطبيب"}, format="json")
        self.assertEqual(bad.status_code, 400, bad.content)
        ok = self.client.patch(
            f"/api/bookings/{booking.data['id']}/",
            {"status": "عند الطبيب", "payment_confirmed": True,
             "paid_amount": "5000"}, format="json")
        self.assertEqual(ok.status_code, 200, ok.content)
        lab = self.client.post("/api/lab-requests/", {
            "request_date": "2026-01-06", "patient": patient["id"],
            "booking": booking.data["id"], "total_amount": "3000",
            "discount": "0", "paid_amount": "0"}, format="json")
        self.assertEqual(lab.status_code, 201, lab.content)
        self.assertEqual(lab.data["booking"], booking.data["id"])
        self.assertEqual(lab.data["status"], "بانتظار تأكيد الدفع")
        bad = self.client.patch(f"/api/lab-requests/{lab.data['id']}/",
                                {"status": "نُفّذ"}, format="json")
        self.assertEqual(bad.status_code, 400, bad.content)
        ok = self.client.patch(
            f"/api/lab-requests/{lab.data['id']}/",
            {"status": "جاهز للتنفيذ", "payment_confirmed": True,
             "paid_amount": "3000"}, format="json")
        self.assertEqual(ok.status_code, 200, ok.content)
