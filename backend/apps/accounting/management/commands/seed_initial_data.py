"""Idempotent initial data: chart of accounts first, then the rest.

Safe to run repeatedly — existing rows are never duplicated or overwritten.
Exchange rates other than YER are placeholders (1) for the accountant to
set from the currencies screen; they are not real market rates.
"""
import csv
from datetime import date
from pathlib import Path

from django.core.management.base import BaseCommand

from apps.accounting.models import (AccountBalance, ChartAccount, Currency,
                                    FiscalYear, PaymentMethod)

CSV_PATH = Path(__file__).resolve().parents[2] / "chart_of_accounts.csv"


class Command(BaseCommand):
    help = "Seed chart of accounts, currencies, fiscal year, payment methods"

    def handle(self, *args, **options):
        created = self.seed_chart()
        self.stdout.write(f"Chart of accounts: {created} created, "
                          f"{ChartAccount.objects.count()} total")
        for code, name_ar, name_en in [
                ("YER", "ريال يمني", "Yemeni Rial"),
                ("SAR", "ريال سعودي", "Saudi Riyal"),
                ("USD", "دولار أمريكي", "US Dollar")]:
            Currency.objects.get_or_create(
                code=code, defaults={"name_ar": name_ar, "name_en": name_en,
                                     "exchange_rate": 1})
        FiscalYear.objects.get_or_create(
            code="2026", defaults={"name": "2026",
                                   "start_date": date(2026, 1, 1),
                                   "end_date": date(2026, 12, 31)})
        cash = ChartAccount.objects.filter(code="1210101001").first() or ChartAccount.objects.filter(code="1210101").first()
        bank = ChartAccount.objects.filter(code="1220101001").first() or ChartAccount.objects.filter(code="122").first()
        for code, name, method_type, account in [
                ("1", "صندوق", "صندوق", cash),
                ("2", "جوالي", "محفظة", None),
                ("3", "بنك الكريمي", "بنك", bank)]:
            PaymentMethod.objects.get_or_create(
                code=code, defaults={"name": name, "method_type": method_type,
                                     "account": account})
        # Level-6 leaf sub-accounts: balances live only on level 6.
        bank_parent = ChartAccount.objects.get(code="12201")
        if not bank_parent.children.exists():
            ChartAccount.objects.create(name="حسابات البنوك", parent=bank_parent,
                                        nature=bank_parent.nature)
        for parent_code, name in [("1210101", "الصندوق الرئيسي — رصيد"),
                                  ("1220101", "البنوك — رصيد"),
                                  ("2110101", "رأس المال — رصيد")]:
            parent = ChartAccount.objects.get(code=parent_code)
            if not parent.children.exists():
                ChartAccount.objects.create(name=name, parent=parent,
                                            nature=parent.nature)
        fiscal = FiscalYear.objects.get(code="2026")
        samples = [("1210101001", "YER", 5000000, 0), ("1220101001", "YER", 15000000, 0),
                   ("2110101001", "YER", 0, 20000000), ("1210101001", "SAR", 20000, 0),
                   ("1220101001", "SAR", 80000, 0), ("2110101001", "SAR", 0, 100000),
                   ("1210101001", "USD", 5000, 0), ("1220101001", "USD", 20000, 0),
                   ("2110101001", "USD", 0, 25000)]
        for account_code, currency_code, debit, credit in samples:
            AccountBalance.objects.get_or_create(
                account=ChartAccount.objects.get(code=account_code),
                fiscal_year=fiscal,
                currency=Currency.objects.get(code=currency_code),
                defaults={"debit": debit, "credit": credit,
                          "note": "رصيد افتتاحي نموذجي — عدّله من هنا"})
        self.stdout.write(self.style.SUCCESS("Initial data ready."))

    def seed_chart(self):
        rows = list(csv.DictReader(CSV_PATH.open(encoding="utf-8-sig")))
        by_code = {a.code: a for a in ChartAccount.objects.all()}
        created = 0
        # Parents before children: sort by level.
        for row in sorted(rows, key=lambda r: int(r["level"])):
            code = row["code"].strip()
            if code in by_code:
                continue
            parent_code = row["parent_code"].strip()
            parent = by_code.get(parent_code) if parent_code != "0" else None
            account = ChartAccount.objects.create(
                code=code, name=row["name"].strip(), parent=parent,
                nature=row["nature"].strip())
            by_code[code] = account
            created += 1
        return created
