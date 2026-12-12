import json
from datetime import timedelta

import pytest
from django.urls import reverse

from apps.assistant import llm
from apps.assistant.models import AiCall
from apps.assistant.tests.test_assistant import FakeLlm, text_resp
from apps.leasing.models import Charge
from apps.payments import reminders, services
from apps.payments.models import PaymentLink, ReminderLog
from apps.payments.tests.test_payments import make_lease

pytestmark = pytest.mark.django_db


@pytest.fixture
def tenant(org, user):
    return make_lease(org, user)


def first_charge(tenant):
    return Charge.objects.filter(tenant=tenant).order_by("due_date").first()


def test_reminder_stages_and_no_duplicates(org, user, tenant, _sms_outbox):
    services.register_settlement_account(
        org=org, bank_code="058", bank_name="GTB", account_number="0123456789", account_name="Obi", by=user
    )
    charge = first_charge(tenant)
    due = charge.due_date

    assert reminders.send_due_reminders(today=due - timedelta(days=7)) == {"sent": 1}
    to, text = _sms_outbox[-1]
    assert to == tenant.phone_number and "is due on" in text and "NGN 100,000.00" in text
    assert "/pay/HSK" in text and text.endswith("- Obi Properties")
    assert PaymentLink.objects.count() == 1

    # Rerunning the same day sends nothing new.
    assert reminders.send_due_reminders(today=due - timedelta(days=7)) == {"sent": 0}
    # Days with no stage send nothing.
    assert reminders.send_due_reminders(today=due - timedelta(days=5)) == {"sent": 0}

    reminders.send_due_reminders(today=due)
    assert "due today" in _sms_outbox[-1][1]
    reminders.send_due_reminders(today=due + timedelta(days=3))
    assert "overdue" in _sms_outbox[-1][1]
    assert set(ReminderLog.objects.values_list("stage", flat=True)) == {"before_7", "due", "late_3"}


def test_no_reminder_for_paid_charges_or_when_disabled(org, user, tenant, _sms_outbox):
    charge = first_charge(tenant)
    Charge.objects.filter(pk=charge.pk).update(amount_paid=charge.amount, status="paid")
    assert reminders.send_due_reminders(today=charge.due_date) == {"sent": 0}

    second = Charge.objects.filter(tenant=tenant).order_by("due_date")[1]
    org.rent_reminders_enabled = False
    org.save()
    assert reminders.send_due_reminders(today=second.due_date) == {"sent": 0}


def test_reminder_without_payout_account_has_no_link(org, tenant, _sms_outbox):
    charge = first_charge(tenant)
    reminders.send_due_reminders(today=charge.due_date - timedelta(days=1))
    assert "contact your landlord" in _sms_outbox[-1][1]
    assert PaymentLink.objects.count() == 0


# --- Bills and AI wording ----------------------------------------------------------------------------


def _fake(monkeypatch, *messages):
    monkeypatch.setattr(
        llm, "client", lambda: FakeLlm(*[text_resp(json.dumps({"message": m})) for m in messages])
    )


def _add_bill(tenant, charge, kind, naira):
    return Charge.objects.create(
        organization=charge.organization,
        lease=charge.lease,
        unit=charge.unit,
        tenant=tenant,
        kind=kind,
        due_date=charge.due_date,
        amount=naira * 100,
    )


def test_one_reminder_names_every_bill_due_that_day(org, tenant, _sms_outbox):
    charge = first_charge(tenant)
    _add_bill(tenant, charge, "electricity", 15_000)
    assert reminders.send_due_reminders(today=charge.due_date) == {"sent": 1}
    text = _sms_outbox[-1][1]
    assert "rent and electricity bill of NGN 115,000.00 are due today" in text
    assert ReminderLog.objects.filter(written_by="template").count() == 2


def test_ai_wording_used_only_when_switched_on_and_checks_pass(org, user, tenant, _sms_outbox, monkeypatch):
    services.register_settlement_account(
        org=org, bank_code="058", bank_name="GTB", account_number="0123456789", account_name="Obi", by=user
    )
    charge = first_charge(tenant)
    good = "Hi Chidi, a quick heads-up: your rent of NGN 100,000.00 is due soon. {pay} Thank you!"
    _fake(monkeypatch, good, good)

    # Off by default: the template goes out and the model is not called.
    reminders.send_due_reminders(today=charge.due_date - timedelta(days=7))
    assert "is due on" in _sms_outbox[-1][1] and not AiCall.objects.exists()

    org.ai_reminder_wording = True
    org.save()
    reminders.send_due_reminders(today=charge.due_date - timedelta(days=1))
    text = _sms_outbox[-1][1]
    assert text.startswith("Hi Chidi, a quick heads-up") and "Pay: http" in text and "/pay/HSK" in text
    assert text.endswith("- Obi Properties")
    assert ReminderLog.objects.get(stage="before_1").written_by == "ai"


@pytest.mark.parametrize(
    "bad",
    [
        "Hi Chidi, pay NGN 100,000.00 now or we will evict you. {pay}",  # threat
        "Hi Chidi, your rent of NGN 100,000.00 plus NGN 5,000.00 is overdue. {pay}",  # invented amount
        "Hi Chidi, your rent of NGN 100,000.00 is overdue. Pay at https://evil.example",  # own link, no {pay}
        "Hello there, your rent of NGN 100,000.00 is overdue. {pay}",  # no first name
        "Hi Chidi, your rent of NGN 100,000 is overdue. {pay}",  # amount not exact
    ],
)
def test_ai_wording_failing_a_check_falls_back_to_template(org, tenant, _sms_outbox, monkeypatch, bad):
    org.ai_reminder_wording = True
    org.save()
    charge = first_charge(tenant)
    _fake(monkeypatch, bad)
    reminders.send_due_reminders(today=charge.due_date + timedelta(days=7))
    text = _sms_outbox[-1][1]
    assert "now overdue" in text and "evil" not in text and "evict" not in text
    assert ReminderLog.objects.get(stage="late_7").written_by == "template"


def test_pidgin_template_for_tenant_who_prefers_pidgin(org, tenant, _sms_outbox, django_user_model):
    tenant.user = django_user_model.objects.create_user(
        phone_number="+2348011112222", preferred_language="pcm"
    )
    tenant.save()
    charge = first_charge(tenant)
    _add_bill(tenant, charge, "water", 3_000)
    reminders.send_due_reminders(today=charge.due_date)
    text = _sms_outbox[-1][1]
    assert "house rent and water bill wey be NGN 103,000.00 don due today" in text
    assert "Abeg contact your landlord" in text


def test_reminder_preview_uses_sample_data_and_needs_org_manage(auth_client, org, monkeypatch):
    url = reverse("v1:reminder-preview", args=[org.pk])
    _fake(monkeypatch, "Hi Ada, your rent and electricity bill of NGN 185,000.00 is 7 days late. {pay}")
    body = auth_client.get(url, {"stage": "late_7"}).json()
    assert body["sample"] is True and "Hi Ada" in body["template"] and "now overdue" in body["template"]
    assert body["ai"].startswith("Hi Ada, your rent and electricity bill") and "HSK-SAMPLE" in body["ai"]
    assert body["ai"].endswith(f"- {org.name}")

    # AI unavailable: still a preview, just no AI text.
    monkeypatch.setattr(llm, "client", lambda: FakeLlm())
    assert auth_client.get(url, {"stage": "due", "language": "pcm"}).json()["ai"] is None
