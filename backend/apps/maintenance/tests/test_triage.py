import json

import pytest
from django.urls import reverse

from apps.assistant import llm
from apps.assistant.tests.test_assistant import FakeLlm, text_resp
from apps.estates import services as estates
from apps.estates.tests.test_estates import staff
from apps.maintenance import triage
from apps.maintenance.models import Ticket
from apps.maintenance.tests.test_maintenance import as_, org_url
from conftest import make_user

pytestmark = pytest.mark.django_db


def ai(monkeypatch, **out):
    body = {"category": "other", "priority": "low", "title": "Fault", **out}
    monkeypatch.setattr(llm, "client", lambda: FakeLlm(*[text_resp(json.dumps(body))] * 3))


def ai_down(monkeypatch):
    class Down:
        def create(self, **kw):
            raise llm.LlmUnavailable("down")

    monkeypatch.setattr(llm, "client", lambda: Down())


@pytest.mark.parametrize(
    "text,category,priority,danger",
    [
        ("I smell gas in the kitchen", "other", "emergency", True),
        ("Sparks coming out of the socket in the parlour", "electrical", "emergency", True),
        ("Pipe burst, water everywhere in the bathroom", "plumbing", "emergency", True),
        ("Kitchen tap dey leak since morning", "plumbing", "urgent", False),
        ("The roof is leaking when it rains", "roofing", "urgent", False),
        ("No light in my bedroom, the bulb holder is bad", "electrical", "urgent", False),
        ("My AC is not cooling", "ac", "normal", False),
        ("Paint is peeling in the sitting room, no rush", "painting", "low", False),
        ("Rats in the store", "pest", "normal", False),
    ],
)
def test_rules(text, category, priority, danger):
    r = triage.rules(text)
    assert (r["category"], r["priority"], r["danger"]) == (category, priority, danger)
    assert bool(r["safety_tip"]) == danger


def test_ai_refines_but_never_lowers_danger(monkeypatch):
    ai(monkeypatch, category="appliance", priority="low", title="Gas cooker leaking")
    s = triage.suggest("I smell gas near the cooker")
    assert s["suggested_by"] == "ai" and s["category"] == "appliance" and s["title"] == "Gas cooker leaking"
    assert s["priority"] == "emergency" and s["danger"] and "gas cylinder" in s["safety_tip"]
    ai(monkeypatch, category="plumbing", priority="urgent", title="Toilet cistern not filling")
    s = triage.suggest("the toilet no dey flush")
    assert (s["category"], s["priority"]) == ("plumbing", "urgent")  # AI raised normal -> urgent


def test_triage_endpoint_and_report_without_category(api_client, tenant_user, lease, monkeypatch):
    ai_down(monkeypatch)
    c = as_(api_client, tenant_user)
    r = c.post(
        reverse("v1:my-ticket-triage"), {"description": "Sparks from the socket by my bed"}, format="json"
    )
    assert r.status_code == 200
    assert r.json()["priority"] == "emergency" and r.json()["suggested_by"] == "rules"
    assert "main switch" in r.json()["safety_tip"]
    made = c.post(
        reverse("v1:my-ticket-list"),
        {"lease": str(lease.pk), "description": "The kitchen sink is leaking under the cabinet."},
        format="json",
        HTTP_IDEMPOTENCY_KEY="ticket-key-triage-001",
    )
    assert made.status_code == 201, made.json()
    t = Ticket.objects.get(pk=made.json()["id"])
    assert (t.category, t.priority) == ("plumbing", "urgent") and t.title.startswith("The kitchen sink")


@pytest.fixture
def estate_setup(org, user):
    e = estates.create_estate(org=org, by=user, name="Palm Grove Estate", address="1 Palm Ave")
    estates.add_houses(e, ["A1"])
    resident = make_user(phone="+2348031119999", first="Femi")
    estates.approve(estates.join(user=resident, code=e.join_code, house="A1"), by=user)
    return e, resident


def test_estate_resident_reports_fault_and_estate_admin_approves(
    api_client, org, estate_setup, monkeypatch, _sms_outbox
):
    e, resident = estate_setup
    admin = staff(org, "estate_admin", "+2348030000055")
    ai(monkeypatch, category="electrical", priority="normal", title="Street light out by Gate 1")
    _sms_outbox.clear()
    r = as_(api_client, resident).post(
        reverse("v1:my-ticket-estate-fault"),
        {
            "estate": str(e.pk),
            "description": "The street light by gate 1 no dey work for 3 days",
            "where": "Gate 1",
        },
        format="json",
    )
    assert r.status_code == 201, r.json()
    t = Ticket.objects.get(pk=r.json()["id"])
    assert t.organization == org and t.unit.label == "A1" and t.lease is None
    assert (t.category, t.title) == (
        "electrical",
        "Street light out by Gate 1",
    ) and "Where: Gate 1" in t.description
    assert "+2348030000055" in {p for p, _t in _sms_outbox}  # the estate office hears
    mine = as_(api_client, resident).get(reverse("v1:my-ticket-list")).json()["results"]
    assert [x["id"] for x in mine] == [str(t.pk)]
    ok = as_(api_client, admin).post(org_url("ticket-approve", org, t.pk), {"note": ""}, format="json")
    assert ok.status_code == 200, ok.json()


def test_only_verified_residents_report_faults(api_client, estate_setup):
    e, _resident = estate_setup
    stranger = make_user(phone="+2348031118888", first="Out")
    r = as_(api_client, stranger).post(
        reverse("v1:my-ticket-estate-fault"),
        {"estate": str(e.pk), "description": "Gate is broken badly"},
        format="json",
    )
    assert r.status_code == 400
