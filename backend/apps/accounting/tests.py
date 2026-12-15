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
        self.assertEqual(ChartAccount.objects.count(), 95)
        self.assertEqual(
            list(PaymentMethod.objects.order_by("code")
                 .values_list("name", flat=True)),
            ["صندوق", "جوالي", "بنك الكريمي"])
        self.assertTrue(Currency.objects.filter(code="YER").exists())

    def test_chart_add_and_edit(self):
        parent = ChartAccount.objects.get(code="12201")
        res = self.client.post("/api/chart-accounts/", {
            "code": "1220101", "name": "بنك الكريمي", "parent": parent.id,
            "nature": "مدين"}, format="json")
        self.assertEqual(res.status_code, 201, res.content)
        self.assertEqual(res.data["level"], parent.level + 1)
        res = self.client.patch(f"/api/chart-accounts/{res.data['id']}/",
                                {"name": "بنك الكريمي - رئيسي"}, format="json")
        self.assertEqual(res.status_code, 200, res.content)

    def test_balance_per_currency_and_validation(self):
        account = ChartAccount.objects.get(code="1210101")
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

    def test_dashboard(self):
        res = self.client.get("/api/dashboard/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["chart_accounts"], 95)
