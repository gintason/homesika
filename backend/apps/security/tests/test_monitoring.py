import json

import pytest
from django.urls import reverse

from apps.assistant import llm
from apps.assistant.tests.test_assistant import FakeLlm, text_resp
from apps.estates.tests.test_estates import as_, org_url
from apps.security import monitoring
from apps.security.models import PanicAlert, SecurityReport
from apps.security.tests.test_alerts import GUARD_TOKEN, trigger

pytestmark = pytest.mark.django_db


def report(client, estate, text, where=""):
    return client.post(
        reverse("v1:my-security-report-list"),
        {"estate": str(estate.pk), "description": text, "where": where},
        format="json",
    )


def ai_says(monkeypatch, **out):
    body = {
        "category": "other",
        "urgency": "low",
        "danger_now": False,
        "summary": "s",
        "recommended_action": "a",
        **out,
    }
    fake = FakeLlm(*[text_resp(json.dumps(body)) for _ in range(10)])
    monkeypatch.setattr(llm, "client", lambda: fake)
    return fake


@pytest.mark.parametrize(
    "text,category,urgency,danger",
    [
        ("Two men with guns at the back fence right now", "violence", "critical", True),
        ("I smell gas near Block C", "fire_hazard", "critical", True),
        ("Someone jumped the fence behind A3 last night", "intrusion", "high", False),
        ("Thieves are breaking in to A2 right now, help", "intrusion", "high", True),
        ("A strange man has been watching the gate since morning", "suspicious", "medium", False),
        ("The street light by Gate 1 is not working", "infrastructure", "low", False),
        ("Loud music from A2 every night", "noise", "low", False),
        ("Please can someone check on things", "other", "medium", False),
    ],
)
def test_rules_sort_reports(text, category, urgency, danger):
    assert monitoring.rules_triage(text) == {"category": category, "urgency": urgency, "danger_now": danger}


def test_urgent_report_alerts_security_at_once_even_without_ai(
    api_client, estate, people, monkeypatch, _push_outbox, _sms_outbox
):
    class Down:
        def create(self, **kw):
            raise llm.LlmUnavailable("down")

    monkeypatch.setattr(llm, "client", lambda: Down())
    _push_outbox.clear()
    _sms_outbox.clear()
    r = report(
        as_(api_client, people["raiser"].user), estate, "Armed men at the back fence now", "Back fence"
    )
    assert r.status_code == 201, r.data
    assert r.data["urgency"] == "critical" and r.data["call_police"] is True
    rep = SecurityReport.objects.get(pk=r.data["id"])
    assert rep.triaged_by == "rules" and rep.staff_notified_at  # AI down: rules alone alerted security
    assert GUARD_TOKEN in {p.token for p in _push_outbox}
    assert "critical security report" in _push_outbox[0].title.lower()
    assert _sms_outbox  # critical: SMS too, even for staff with the app


def test_ai_can_raise_urgency_and_then_security_hears(api_client, estate, people, monkeypatch, _push_outbox):
    fake = ai_says(
        monkeypatch,
        category="suspicious",
        urgency="high",
        danger_now=False,
        summary="Same car seen circling the estate 3 times; occupants photographing houses.",
        recommended_action="Send a guard to note the plate and watch Gate 1.",
    )
    _push_outbox.clear()
    r = report(
        as_(api_client, people["raiser"].user),
        estate,
        "Same black car went round 3 times and they were taking pictures of houses",
    )
    rep = SecurityReport.objects.get(pk=r.data["id"])
    assert rep.triaged_by == "ai" and rep.urgency == "high" and rep.category == "suspicious"
    assert rep.staff_notified_at and GUARD_TOKEN in {p.token for p in _push_outbox}
    assert "Same black car" in fake.calls[0]["messages"][0]["content"]  # as data, inside <data>


def test_ai_cannot_lower_urgency(api_client, estate, people, monkeypatch):
    ai_says(monkeypatch, category="noise", urgency="low", summary="Noise", recommended_action="Ignore")
    r = report(as_(api_client, people["raiser"].user), estate, "Somebody broke in to A2 and stole the TV")
    rep = SecurityReport.objects.get(pk=r.data["id"])
    assert rep.urgency == "high" and rep.category == "intrusion"  # rules' category and urgency stand


def test_low_report_does_not_alert_and_desk_handles_it(
    api_client, org, estate, people, monkeypatch, _push_outbox
):
    ai_says(
        monkeypatch,
        category="infrastructure",
        urgency="low",
        summary="Light out at Gate 1",
        recommended_action="Log a repair",
    )
    _push_outbox.clear()
    r = report(as_(api_client, people["raiser"].user), estate, "The light at Gate 1 is broken", "Gate 1")
    assert not _push_outbox
    guard = as_(api_client, people["guard"])
    desk = guard.get(org_url("security-report-list", org), {"estate": str(estate.pk)})
    item = desk.data["results"][0]
    assert item["summary"] == "Light out at Gate 1" and item["house"].endswith("A1")
    url = org_url("security-report-resolve", org, r.data["id"])
    assert guard.post(url, {}, format="json").status_code == 400  # a note is required to close
    done = guard.post(url, {"note": "Electrician replaced the bulb"}, format="json")
    assert done.status_code == 200 and done.data["status"] == "resolved"
    assert not guard.get(org_url("security-report-list", org)).data["results"]
    mine = as_(api_client, people["raiser"].user).get(reverse("v1:my-security-report-list"))
    assert mine.data["results"][0]["note"] == "Electrician replaced the bulb"


def test_only_members_can_report_and_residents_cannot_see_the_desk(api_client, org, estate, people):
    from conftest import make_user

    outsider = make_user(phone="+2348039999999", first="Out")
    assert report(as_(api_client, outsider), estate, "Something odd at the gate").status_code == 400
    assert report(as_(api_client, people["raiser"].user), estate, "odd").status_code == 400  # too short
    r = as_(api_client, people["raiser"].user).get(org_url("security-report-list", org))
    assert r.status_code == 404


def test_alert_shows_context(api_client, org, estate, people, monkeypatch):
    ai_says(monkeypatch)
    report(as_(api_client, people["neighbour"].user), estate, "A strange man is hanging around A1", "A1")
    r = trigger(as_(api_client, people["raiser"].user), estate)
    detail = as_(api_client, people["guard"]).get(org_url("alert-detail", org, r.data["id"]))
    ctx = detail.data["related"]
    assert ctx["recent_reports"][0]["where"] == "A1" and ctx["earlier_alerts_same_house_30d"] == 0


def test_digest_uses_ai_only_when_numbers_match(api_client, org, estate, people, monkeypatch):
    ai_says(monkeypatch)
    for text in ("Loud music from A2 again tonight", "Strange man watching the gate"):
        report(as_(api_client, people["raiser"].user), estate, text, "Gate 1")
    PanicAlert.objects.create(estate=estate, raised_by=people["raiser"].user, status="false_alarm")
    url = org_url("alert-digest", org)
    good = {
        "summary": "2 reports and 1 alert this week, which was a false alarm.",
        "patterns": ["2 reports at gate 1."],
        "suggestions": ["Check the gate light."],
    }
    monkeypatch.setattr(llm, "client", lambda: FakeLlm(*[text_resp(json.dumps(good))] * 3))
    d = as_(api_client, people["guard"]).get(url, {"estate": str(estate.pk)}).data
    assert d["written_by"] == "ai" and d["facts"]["reports"] == 2 and d["facts"]["false_alarms"] == 1
    assert d["facts"]["repeated_places"] == {"gate 1": 2}
    bad = {**good, "summary": "9 break-ins this week."}  # a number not in the facts
    monkeypatch.setattr(llm, "client", lambda: FakeLlm(*[text_resp(json.dumps(bad))] * 3))
    d = api_client.get(url, {"estate": str(estate.pk)}).data
    assert d["written_by"] == "template" and "2 security reports" in d["summary"]


def test_weekly_digest_goes_to_managers_only(
    api_client, org, user, estate, people, monkeypatch, _push_outbox
):
    from apps.notifications.models import PushDevice

    PushDevice.objects.create(user=user, token="ExponentPushToken[owner-aaaaaaaaaaaa]", platform="ios")
    ai_says(monkeypatch)
    report(as_(api_client, people["raiser"].user), estate, "Loud music from A2 again tonight")
    _push_outbox.clear()
    assert monitoring.send_weekly_digests() == 1
    assert {p.token for p in _push_outbox} == {"ExponentPushToken[owner-aaaaaaaaaaaa]"}
