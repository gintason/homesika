import json
from datetime import timedelta

import pytest
from django.urls import reverse
from django.utils import timezone

from apps.assistant import llm, tools
from apps.assistant.principal import for_user
from apps.assistant.tests.test_assistant import FakeLlm, text_resp
from apps.leasing import services, tenancy
from apps.leasing.models import Charge, Lease, RenewalNotice
from apps.properties.models import Property, Unit
from conftest import make_user

pytestmark = pytest.mark.django_db


def url(name, org, *args):
    return reverse(f"v1:{name}", args=[org.pk, *args])


def lease(org, label, name, phone, *, started_days_ago, ends_in, rent, freq):
    prop = Property.objects.get_or_create(organization=org, name="Palm Court", defaults={"address": "Lekki"})[
        0
    ]
    unit = Unit.objects.create(property=prop, label=label)
    tenant = services.create_tenant(org=org, by=None, full_name=name, phone_number=phone)
    today = timezone.localdate()
    obj = Lease.objects.create(
        organization=org,
        unit=unit,
        tenant=tenant,
        start_date=today - timedelta(days=started_days_ago),
        end_date=today + timedelta(days=ends_in),
        rent_amount=rent * 100,
        rent_frequency=freq,
    )
    return services.activate_lease(obj, by=None)


@pytest.fixture
def book(org):
    good = lease(
        org,
        "A1",
        "Amina Bello",
        "+2348031110001",
        started_days_ago=335,
        ends_in=30,
        rent=1_200_000,
        freq="annual",
    )
    Charge.objects.filter(lease=good).update(status="paid", amount_paid=models_amount())
    owing = lease(
        org,
        "A2",
        "Chidi Okafor",
        "+2348031110002",
        started_days_ago=200,
        ends_in=45,
        rent=100_000,
        freq="monthly",
    )
    later = lease(
        org,
        "A3",
        "Grace Eze",
        "+2348031110003",
        started_days_ago=10,
        ends_in=300,
        rent=100_000,
        freq="monthly",
    )
    return {"good": good, "owing": owing, "later": later}


def models_amount():
    from django.db.models import F

    return F("amount")


def ai_reply(monkeypatch, body):
    monkeypatch.setattr(llm, "client", lambda: FakeLlm(*[text_resp(json.dumps(body))] * 3))


def test_renewals_list_with_rule_based_suggestions(auth_client, org, book):
    r = auth_client.get(url("renewals", org))
    assert r.status_code == 200
    rows = {x["tenant_name"]: x for x in r.json()}
    assert set(rows) == {"Amina Bello", "Chidi Okafor"}  # Grace's lease ends in 300 days
    assert rows["Amina Bello"]["suggestion"] == "ready" and rows["Amina Bello"]["owed"] == "0.00"
    assert rows["Amina Bello"]["days_left"] == 30
    chidi = rows["Chidi Okafor"]
    assert chidi["suggestion"] == "review" and chidi["days_overdue"] >= 30 and float(chidi["owed"]) > 0
    assert chidi["paid_late_or_unpaid_12m"] == chidi["charges_due_12m"] >= 6
    assert len(auth_client.get(url("renewals", org), {"days": 365}).json()) == 3


def test_briefing_ai_text_only_when_numbers_check_out(auth_client, org, book, monkeypatch):
    ai_reply(
        monkeypatch,
        {
            "summary": "2 of 3 units are let and Chidi Okafor owes rent.",
            "priorities": ["Talk to Chidi Okafor (A2, Palm Court) about what he owes."],
        },
    )
    b = auth_client.get(url("tenancy-briefing", org)).json()
    assert b["written_by"] == "ai" and b["priorities"][0].startswith("Talk to Chidi")
    assert {r["tenant"] for r in b["facts"]["renewals_next_60_days"]} == {"Amina Bello", "Chidi Okafor"}
    ai_reply(monkeypatch, {"summary": "You are owed NGN 9,999,999.", "priorities": []})
    b = auth_client.get(url("tenancy-briefing", org)).json()
    assert b["written_by"] == "template" and "3 of 3 units are let" in b["summary"]
    assert any("Chidi Okafor" in p for p in b["priorities"])


def test_draft_then_person_sends_notice(auth_client, org, book, monkeypatch, _sms_outbox):
    lid = str(book["good"].pk)
    good = (
        "Hello Amina, your lease for A1, Palm Court ends soon. We'd be glad to renew at NGN 1,320,000.00 "
        "per year. Kindly reply to confirm."
    )
    ai_reply(monkeypatch, {"message": good})
    r = auth_client.post(url("lease-renewal-draft", org, lid), {"proposed_rent": "1320000"}, format="json")
    assert r.status_code == 200 and r.json() == {"message": good, "written_by": "ai"}
    ai_reply(monkeypatch, {"message": "Hello Amina, renew at NGN 2,000,000 per year."})  # invented amount
    r = auth_client.post(url("lease-renewal-draft", org, lid), {"proposed_rent": "1320000"}, format="json")
    assert r.json()["written_by"] == "template" and "NGN 1,320,000.00 per year" in r.json()["message"]
    _sms_outbox.clear()
    sent = auth_client.post(
        url("lease-renewal-notices", org, lid),
        {"message": good + " Thanks!", "proposed_rent": "1320000", "drafted_by_ai": True},
        format="json",
    )
    assert sent.status_code == 201 and sent.json()["proposed_rent"] == "1320000.00"
    assert [p for p, _t in _sms_outbox] == ["+2348031110001"] and "Thanks!" in _sms_outbox[0][1]
    n = RenewalNotice.objects.get()
    assert n.drafted_by_ai and n.proposed_rent == 132_000_000
    rows = {x["tenant_name"]: x for x in auth_client.get(url("renewals", org)).json()}
    assert rows["Amina Bello"]["last_notice_at"]
    assert len(auth_client.get(url("lease-renewal-notices", org, lid)).json()) == 1
    plain = auth_client.post(
        url("lease-renewal-notices", org, lid), {"message": "Your lease ends soon, call us."}
    )
    assert plain.status_code == 201 and plain.json()["proposed_rent"] is None  # no rent offered, form-encoded


def test_roles_and_assistant_tool(api_client, org, user, book):
    from apps.orgs.models import Membership

    agent = make_user(phone="+2348030000077", first="Agent")
    Membership.objects.create(organization=org, user=agent, role="agent", status="active")
    api_client.force_authenticate(agent)
    assert api_client.get(url("renewals", org)).status_code == 200  # tenant.view
    assert api_client.get(url("tenancy-briefing", org)).status_code == 403  # no payment.view
    lid = str(book["good"].pk)
    assert api_client.post(url("lease-renewal-notices", org, lid), {"message": "x" * 20}).status_code == 403
    out = tools.list_renewals(for_user(agent), None, str(org.pk), 90)
    assert {r["tenant"] for r in out["leases_ending"]} == {"Amina Bello", "Chidi Okafor"}
    assert out["leases_ending"][0]["owes_now"] == "not visible to your role"
    owner = tools.list_renewals(for_user(user), None, str(org.pk), 90)
    assert owner["leases_ending"][1]["owes_now"] != "not visible to your role"


def test_monday_heads_up_skips_leases_already_noticed(org, user, book, _push_outbox):
    from apps.notifications.models import PushDevice

    PushDevice.objects.create(user=user, token="ExponentPushToken[owner-aaaaaaaaaaaa]", platform="ios")
    _push_outbox.clear()
    assert tenancy.weekly_renewal_heads_up() == 1
    assert (
        "Amina Bello (A1)" in _push_outbox[0].body and "Chidi" not in _push_outbox[0].body
    )  # Chidi: 45 days
    RenewalNotice.objects.create(lease=book["good"], message="Renewal?")
    assert tenancy.weekly_renewal_heads_up() == 0
