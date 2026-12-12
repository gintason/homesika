import json
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest
from django.urls import reverse
from rest_framework.exceptions import ValidationError

from apps.accounting import income_expenditure as ie
from apps.accounting.models import Expense
from apps.assistant import llm, tools
from apps.assistant.principal import for_user
from apps.assistant.tests.test_assistant import FakeLlm, text_resp
from apps.estates import services as estates
from apps.estates.models import DuesCharge, DuesPlan, EstateMember
from apps.leasing import services as leasing
from apps.leasing.models import Charge, Lease
from apps.payments.models import Allocation, Payment
from apps.properties.models import Property, Unit
from conftest import make_user

pytestmark = pytest.mark.django_db
N = 100  # kobo per naira
LAGOS = ZoneInfo("Africa/Lagos")


def pay(org, tenant, charge, naira, when):
    p = Payment.objects.create(
        organization=org,
        tenant=tenant,
        gateway="manual",
        gateway_reference=f"T-{when:%m%d}-{naira}",
        channel="bank_transfer",
        amount=naira * N,
        currency="NGN",
        paid_at=datetime.combine(when, datetime.min.time(), LAGOS),
    )
    Allocation.objects.create(payment=p, charge=charge, amount=naira * N)
    Charge.objects.filter(pk=charge.pk).update(amount_paid=naira * N, status="paid")


@pytest.fixture
def books(org, user):
    prop = Property.objects.create(organization=org, name="Palm Court", address="Lekki")
    unit = Unit.objects.create(property=prop, label="A1")
    tenant = leasing.create_tenant(org=org, by=None, full_name="Chidi Okafor", phone_number="+2348031110002")
    lease = Lease.objects.create(
        organization=org,
        unit=unit,
        tenant=tenant,
        start_date=date(2026, 7, 1),
        end_date=date(2027, 6, 30),
        rent_amount=100_000 * N,
        rent_frequency="monthly",
    )
    leasing.activate_lease(lease, by=None)
    rent = {c.due_date.month: c for c in Charge.objects.filter(lease=lease, kind="rent")}
    pay(org, tenant, rent[8], 100_000, date(2026, 8, 5))
    pay(org, tenant, rent[9], 100_000, date(2026, 9, 3))
    for cat, naira, day in (
        ("repairs", 30_000, date(2026, 9, 10)),
        ("security", 20_000, date(2026, 9, 12)),
        ("repairs", 10_000, date(2026, 8, 20)),
    ):
        Expense.objects.create(organization=org, property=prop, category=cat, amount=naira * N, spent_on=day)
    return {"prop": prop, "tenant": tenant}


def test_parse_period():
    today = date(2026, 10, 15)
    assert ie.parse_period("", today).label == "September 2026"
    q = ie.parse_period("2026-q3", today)
    assert (q.start, q.end) == (date(2026, 7, 1), date(2026, 9, 30))
    assert (q.previous().start, q.previous().end) == (date(2026, 4, 1), date(2026, 6, 30))
    y = ie.parse_period("2026", today)
    assert (y.previous().start, y.previous().end) == (date(2025, 1, 1), date(2025, 12, 31))
    m = ie.parse_period("2026-01", today)
    assert m.previous().start == date(2025, 12, 1)
    with pytest.raises(ValidationError):
        ie.parse_period("Sept", today)


def test_report_figures_csv_and_ai_commentary(auth_client, org, books, monkeypatch):
    url = reverse("v1:income-expenditure", args=[org.pk])
    good = {
        "summary": "September 2026 ended with a surplus of ₦50,000.00 on income of ₦100,000.00.",
        "highlights": ["Repairs and maintenance was the largest cost at ₦30,000.00."],
        "watch": ["Expenditure rose 400% on the previous period."],
    }
    monkeypatch.setattr(llm, "client", lambda: FakeLlm(*[text_resp(json.dumps(good))] * 2))
    r = auth_client.get(url, {"period": "2026-09"}).json()
    assert r["income"] == {"Rent": "100000.00"}
    assert r["expenditure"] == {"Repairs and maintenance": "30000.00", "Security": "20000.00"}
    assert (r["total_income"], r["total_expenditure"], r["surplus"]) == ("100000.00", "50000.00", "50000.00")
    assert r["previous"] == {
        "total_income": "100000.00",
        "total_expenditure": "10000.00",
        "surplus": "90000.00",
    }
    assert r["commentary"]["written_by"] == "ai" and r["commentary"]["summary"] == good["summary"]
    # An invented figure means the plain template instead.
    bad = {**good, "summary": "September made ₦75,000.00."}
    monkeypatch.setattr(llm, "client", lambda: FakeLlm(*[text_resp(json.dumps(bad))] * 2))
    c = auth_client.get(url, {"period": "2026-09"}).json()["commentary"]
    assert c["written_by"] == "template"
    assert c["summary"] == "September 2026: income ₦100,000.00, expenditure ₦50,000.00, a surplus ₦50,000.00."
    csv = auth_client.get(url, {"period": "2026-Q3", "export": "csv"})
    assert (
        csv["Content-Type"] == "text/csv" and "income-expenditure-q3-2026.csv" in csv["Content-Disposition"]
    )
    body = csv.content.decode()
    assert "Total income,200000.00" in body and "Total expenditure,60000.00" in body
    assert auth_client.get(url, {"period": "Sept"}).status_code == 400


def test_estate_scope_shows_dues_by_plan(auth_client, org, user, books, monkeypatch):
    monkeypatch.setattr(llm, "client", lambda: FakeLlm())  # no AI reply queued -> template
    e = estates.create_estate(org=org, by=user, name="Palm Grove Estate", address="1 Palm Ave")
    estates.add_houses(e, ["B1"])
    resident = make_user(phone="+2348031117777", first="Femi")
    member = estates.approve(estates.join(user=resident, code=e.join_code, house="B1"), by=user)
    plan = DuesPlan.objects.create(
        estate=e, name="Security levy", amount=15_000 * N, start_date=date(2026, 9, 1)
    )
    payer = EstateMember.objects.get(pk=member.pk).payer
    charge = Charge.objects.create(
        organization=org,
        unit=member.unit,
        tenant=payer,
        kind="dues",
        due_date=date(2026, 9, 1),
        amount=15_000 * N,
    )
    DuesCharge.objects.create(plan=plan, member=member, charge=charge, period_start=date(2026, 9, 1))
    pay(org, payer, charge, 15_000, date(2026, 9, 2))
    Expense.objects.create(
        organization=org,
        property=e.property,
        category="security",
        amount=12_000 * N,
        spent_on=date(2026, 9, 30),
    )
    r = auth_client.get(
        reverse("v1:income-expenditure", args=[org.pk]), {"period": "2026-09", "estate": str(e.pk)}
    )
    d = r.json()
    assert d["scope"] == "Palm Grove Estate" and d["income"] == {"Security levy": "15000.00"}
    assert d["expenditure"] == {"Security": "12000.00"} and d["surplus"] == "3000.00"
    assert d["commentary"]["written_by"] == "template"


def test_roles_and_assistant_tool(api_client, org, user, books):
    from apps.orgs.models import Membership

    agent = make_user(phone="+2348030000077", first="Agent")
    Membership.objects.create(organization=org, user=agent, role="agent", status="active")
    api_client.force_authenticate(agent)
    assert api_client.get(reverse("v1:income-expenditure", args=[org.pk])).status_code == 403
    out = tools.income_expenditure_report(for_user(user), None, str(org.pk), "2026-09")
    assert out["total_income"] == "100000.00" and out["surplus_or_deficit"] == "50000.00"
    with pytest.raises(tools.ToolError):
        tools.income_expenditure_report(for_user(agent), None, str(org.pk), "2026-09")
