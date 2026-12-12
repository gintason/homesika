"""
Bill reminders by SMS: 7 days and 1 day before, on the due day, then 3/7/14/30 days late.
One message per tenant per stage covers all their charges at that stage (rent, electricity, water,
waste, service charge...), with a pay link when the landlord has a payout account. ReminderLog makes a
rerun of the daily job harmless.

AI wording (opt-in per organization, `ai_reminder_wording`): the model writes the message in the
tenant's language (English or Pidgin) with a kind tone that fits the stage. Code keeps control:
* the model never sees the pay link; it writes a {pay} placeholder that code replaces,
* the exact amount and the tenant's first name must appear, every number must come from the facts,
* threats (eviction, police, disconnection, penalties...) are rejected,
* the organization's name is always appended by code so the sender is clear.
If any check fails, or AI is unavailable, the standard template is sent instead.
"""

import logging
import re
from collections import defaultdict
from datetime import date, timedelta

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.assistant import ai
from apps.core.money import format_money
from apps.leasing.models import Charge
from apps.notifications.services import notify

from . import services
from .models import ReminderLog, SettlementAccount

logger = logging.getLogger(__name__)

# Days relative to the due date -> stage name. Negative = before the due date.
STAGES = {-7: "before_7", -1: "before_1", 0: "due", 3: "late_3", 7: "late_7", 14: "late_14", 30: "late_30"}
STAGE_OFFSET = {stage: offset for offset, stage in STAGES.items()}

# What each charge kind is called in a reminder. TODO(verify): Pidgin wording reviewed by a native speaker.
BILL_NAMES = {
    "en": {
        "rent": "rent",
        "service_charge": "service charge",
        "deposit": "caution deposit",
        "dues": "estate dues",
        "electricity": "electricity bill",
        "water": "water bill",
        "waste": "waste bill",
        "other": "bill",
    },
    "pcm": {
        "rent": "house rent",
        "service_charge": "service charge",
        "deposit": "caution deposit",
        "dues": "estate dues",
        "electricity": "light bill",
        "water": "water bill",
        "waste": "waste (PSP) bill",
        "other": "bill",
    },
}

TEMPLATES = {
    "en": {
        "before": "Hi {name}, your {bills} of {amount} {is_are} due on {due}.",
        "due": "Hi {name}, your {bills} of {amount} {is_are} due today.",
        "late": "Hi {name}, your {bills} of {amount} {was_were} due on {due} and {is_are} now overdue.",
        "pay": "Pay: {url}",
        "no_link": "Please contact your landlord to pay.",
    },
    "pcm": {
        "before": "Hello {name}, your {bills} wey be {amount} go due on {due}.",
        "due": "Hello {name}, your {bills} wey be {amount} don due today.",
        "late": (
            "Hello {name}, your {bills} wey be {amount} suppose don pay since {due}. E don pass the date."
        ),
        "pay": "Pay here: {url}",
        "no_link": "Abeg contact your landlord make you pay.",
    },
}


def _lang(language: str | None) -> str:
    return "pcm" if language == "pcm" else "en"


def bills_label(kinds, language: str = "en") -> str:
    names = BILL_NAMES[_lang(language)]
    order = list(names)  # rent first, then the other bills in a fixed order
    ordered = sorted(set(kinds), key=lambda k: order.index(k) if k in order else len(order))
    labels = list(dict.fromkeys(names.get(k, names["other"]) for k in ordered))
    if len(labels) == 1:
        return labels[0]
    return f"{', '.join(labels[:-1])} and {labels[-1]}"


def _pay_text(language: str, link_url: str) -> str:
    t = TEMPLATES[_lang(language)]
    return t["pay"].format(url=link_url) if link_url else t["no_link"]


def _message(
    stage: str, *, first_name, amount, due: date, org_name, link_url, kinds=("rent",), language="en"
) -> str:
    group = "before" if stage.startswith("before") else ("due" if stage == "due" else "late")
    plural = len(set(kinds)) > 1
    text = TEMPLATES[_lang(language)][group].format(
        name=first_name,
        bills=bills_label(kinds, language),
        amount=amount,
        due=f"{due:%d %b}",
        is_are="are" if plural else "is",
        was_were="were" if plural else "was",
    )
    return f"{text} {_pay_text(language, link_url)} - {org_name}"


# --- AI wording --------------------------------------------------------------------------------------

AI_SYSTEM = (
    "You write one SMS payment reminder from a Nigerian landlord or property manager to a tenant, using "
    "only the facts given. Write in the language named in `language`: 'en' is plain, friendly Nigerian "
    "English; 'pcm' is Nigerian Pidgin. Fit the tone to `stage`: before the due date, a friendly heads-up; "
    "on the due day, a clear reminder; when late, polite and firm, and say that if they have already paid "
    "or need to talk about it, they should reply or call. Never threaten: no eviction, quit notice, court, "
    "police, lawyers, locking or sealing, cutting off light or water, penalties or interest. Address the "
    "tenant by `first_name`. Include `amount` exactly as written (e.g. 'NGN 100,000.00'). Name the bills. "
    "Do not invent any number, date, name or link that is not in the facts. Write the token {pay} exactly "
    "once where the payment instruction goes; code replaces it with the pay link or contact advice. Do not "
    "sign the message: the sender's name is added after it. At most 220 characters, no emojis."
)
AI_SCHEMA = {
    "type": "object",
    "properties": {"message": {"type": "string"}},
    "required": ["message"],
    "additionalProperties": False,
}
THREATS = re.compile(
    r"\b(evict\w*|quit|court|police|lawyer\w*|solicitor\w*|arrest\w*|lock\w*|seal\w*|disconnect\w*|"
    r"cut\w*\s+(off|your|una)|penalt\w*|interest|late\s+fee\w*|shame\w*|sue|legal)\b",
    re.IGNORECASE,
)
STAGE_WORDS = {
    "before_7": "7 days before the due date",
    "before_1": "1 day before the due date",
    "due": "due today",
    "late_3": "3 days late",
    "late_7": "7 days late",
    "late_14": "14 days late",
    "late_30": "30 days late",
}


def ai_message(stage, *, first_name, amount, due, kinds, language, org_name, has_link, organization=None):
    """AI-written body containing the {pay} placeholder, or None if unavailable or any check fails."""
    facts = {
        "language": _lang(language),
        "stage": STAGE_WORDS.get(stage, stage),
        "first_name": first_name,
        "bills": bills_label(kinds, language),
        "amount": amount,
        "due_date": f"{due:%d %B %Y}",
        "days_late": max(STAGE_OFFSET.get(stage, 0), 0),
        "landlord": org_name,
        "can_pay_online": has_link,
    }
    out = ai.structured(
        purpose="payment_reminder",
        system=AI_SYSTEM,
        data=facts,
        schema=AI_SCHEMA,
        organization=organization,
        max_tokens=600,
    )
    if not out:
        return None
    msg = " ".join(out["message"].split())
    checks = (
        10 <= len(msg) <= 240,
        msg.count("{pay}") == 1,
        first_name in msg,
        amount in msg,
        "http" not in msg.lower() and "www." not in msg.lower(),
        not THREATS.search(msg),
        ai.numbers_ok(msg.replace("{pay}", ""), ai.numbers_in(facts)),
    )
    return msg if all(checks) else None


def fill(ai_body: str, *, language: str, link_url: str, org_name: str) -> str:
    return f"{ai_body.replace('{pay}', _pay_text(language, link_url))} - {org_name}"


def preview(org, *, stage: str = "late_7", language: str = "en", today: date | None = None) -> dict:
    """What a reminder looks like, with made-up sample facts (no tenant data goes to the model)."""
    today = today or timezone.localdate()
    due = today - timedelta(days=STAGE_OFFSET.get(stage, 0))
    first_name, kinds = "Ada", ["rent", "electricity"]
    amount = format_money(18500000, org.currency or "NGN", plain=True)
    link_url = "https://homesika.com/pay/HSK-SAMPLE"
    template = _message(
        stage,
        first_name=first_name,
        amount=amount,
        due=due,
        org_name=org.name,
        link_url=link_url,
        kinds=kinds,
        language=language,
    )
    body = ai_message(
        stage,
        first_name=first_name,
        amount=amount,
        due=due,
        kinds=kinds,
        language=language,
        org_name=org.name,
        has_link=True,
        organization=org,
    )
    ai_text = fill(body, language=language, link_url=link_url, org_name=org.name) if body else None
    return {"sample": True, "stage": stage, "language": _lang(language), "template": template, "ai": ai_text}


def send_due_reminders(today: date | None = None) -> dict:
    today = today or timezone.localdate()
    due_dates = {today - timedelta(days=offset): stage for offset, stage in STAGES.items()}
    charges = (
        Charge.objects.filter(
            status__in=Charge.OUTSTANDING,
            due_date__in=list(due_dates),
            organization__rent_reminders_enabled=True,
            organization__is_active=True,
            lease__status="active",
        )
        .select_related("organization", "tenant__user")
        .order_by("due_date", "kind")
    )
    groups: dict[tuple, list[Charge]] = defaultdict(list)
    for charge in charges:
        stage = due_dates[charge.due_date]
        if not ReminderLog.objects.filter(charge=charge, stage=stage).exists():
            groups[(charge.tenant_id, stage)].append(charge)

    payout_orgs = set(
        SettlementAccount.objects.filter(status=SettlementAccount.Status.ACTIVE).values_list(
            "organization_id", flat=True
        )
    )
    sent = 0
    for (_tenant_id, stage), items in groups.items():
        tenant, org = items[0].tenant, items[0].organization
        kinds = [c.kind for c in items]
        due = items[0].due_date
        language = tenant.user.preferred_language if tenant.user_id else "en"
        amount = format_money(sum(c.balance for c in items), items[0].currency, plain=True)
        first_name = tenant.full_name.split(" ")[0]
        # Any AI call happens before the transaction, so no DB lock is held while it runs.
        ai_body = None
        if org.ai_reminder_wording:
            ai_body = ai_message(
                stage,
                first_name=first_name,
                amount=amount,
                due=due,
                kinds=kinds,
                language=language,
                org_name=org.name,
                has_link=org.pk in payout_orgs,
                organization=org,
            )
        try:
            with transaction.atomic():
                link = None
                if org.pk in payout_orgs:
                    link = services.create_link(
                        org=org,
                        tenant=tenant,
                        charge_ids=[c.pk for c in items],
                        description=bills_label(kinds).capitalize(),
                    )
                link_url = services.pay_url(link) if link else ""
                if ai_body:
                    body, written_by = (
                        fill(ai_body, language=language, link_url=link_url, org_name=org.name),
                        "ai",
                    )
                else:
                    written_by = "template"
                    body = _message(
                        stage,
                        first_name=first_name,
                        amount=amount,
                        due=due,
                        org_name=org.name,
                        link_url=link_url,
                        kinds=kinds,
                        language=language,
                    )
                ReminderLog.objects.bulk_create(
                    [
                        ReminderLog(charge=c, stage=stage, payment_link=link, written_by=written_by)
                        for c in items
                    ]
                )
                notify(
                    to=tenant.phone_number,
                    kind="rent_overdue" if stage.startswith("late") else "rent_reminder",
                    wa_params=[
                        first_name,
                        amount,
                        f"{due:%d %b %Y}",
                        link_url or "please contact your landlord to pay",
                        org.name,
                    ],
                    user=tenant.user,
                    organization=org,
                    body=body,
                )
                sent += 1
        except IntegrityError:
            logger.info("Reminder %s for tenant %s already sent", stage, tenant.pk)
    return {"sent": sent}
