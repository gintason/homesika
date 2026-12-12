"""
AI tenant management for property managers: renewals coming up, who owes, and a short briefing.

The code decides; the AI only writes. Every fact (dates, amounts, counts, the renewal suggestion) is
computed here from the records. The AI turns the facts into a briefing or a draft renewal message, and
its text is used only if every number in it appears in the facts; otherwise a template is used. A
person always reads and can edit a draft before it is sent.
"""

from datetime import date, timedelta

from django.db.models import Max
from django.utils import timezone
from django.utils.translation import gettext as _t

from apps.assistant import ai
from apps.core.money import format_money
from apps.notifications.services import notify

from .models import Charge, Lease, RenewalNotice
from .services import arrears_by_lease, org_summary

# The renewal suggestion, decided by these rules (not by the AI).
READY, TALK_FIRST, REVIEW = "ready", "talk_first", "review"


def _history(lease: Lease, today: date) -> dict:
    """Payment behaviour over the last 12 months of this lease's charges."""
    due = Charge.objects.filter(
        lease=lease, due_date__lt=today, due_date__gte=today - timedelta(days=365)
    ).exclude(status__in=(Charge.Status.WAIVED, Charge.Status.VOID))
    paid = due.filter(status=Charge.Status.PAID).annotate(last=Max("allocations__payment__paid_at"))
    on_time = sum(1 for c in paid if c.last and timezone.localtime(c.last).date() <= c.due_date)
    total = due.count()
    return {"charges_due_12m": total, "paid_on_time_12m": on_time, "paid_late_or_unpaid_12m": total - on_time}


def _suggest(owed: int, days_overdue: int, history: dict) -> str:
    if owed and days_overdue >= 30:
        return REVIEW
    if (
        history["charges_due_12m"] >= 3
        and history["paid_late_or_unpaid_12m"] * 2 > history["charges_due_12m"]
    ):
        return REVIEW  # late more often than on time
    if owed:
        return TALK_FIRST
    return READY


def renewals(org, *, days: int = 90, today: date | None = None) -> list[dict]:
    """Active leases ending within `days` (or already past their end date), soonest first."""
    today = today or timezone.localdate()
    leases = (
        Lease.objects.filter(
            organization=org, status=Lease.Status.ACTIVE, end_date__lte=today + timedelta(days=days)
        )
        .select_related("tenant", "unit__property")
        .order_by("end_date")
    )
    owing = {r["lease_id"]: r for r in arrears_by_lease(org, today)}
    last_notice = dict(
        RenewalNotice.objects.filter(lease__in=leases)
        .values("lease")
        .annotate(at=Max("created_at"))
        .values_list("lease", "at")
    )
    rows = []
    for lease in leases:
        debt = owing.get(lease.pk)
        owed, overdue = (debt["owed"], debt["days_overdue"]) if debt else (0, 0)
        history = _history(lease, today)
        rows.append(
            {
                "lease": lease,
                "tenant_name": lease.tenant.full_name,
                "tenant_phone": lease.tenant.phone_number,
                "unit": lease.unit.label,
                "property": lease.unit.property.name,
                "end_date": lease.end_date,
                "days_left": (lease.end_date - today).days,
                "rent_amount": lease.rent_amount,
                "rent_frequency": lease.rent_frequency,
                "currency": lease.currency,
                "owed": owed,
                "days_overdue": overdue,
                **history,
                "suggestion": _suggest(owed, overdue, history),
                "last_notice_at": last_notice.get(lease.pk),
            }
        )
    return rows


# ---- Briefing ----------------------------------------------------------------------------------------

BRIEFING_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string", "description": "Two or three sentences on where things stand"},
        "priorities": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Up to 5 things to do this week, most important first, naming the tenant and unit",
        },
    },
    "required": ["summary", "priorities"],
    "additionalProperties": False,
}
BRIEFING_SYSTEM = (
    "You help a Nigerian landlord or property manager plan their week. From the facts Homesika computed, "
    "write a short, plain summary and up to five priorities (chase overdue rent, start renewal talks, fill "
    "vacant units), most important first. Use only the numbers, names and amounts given; never invent any. "
    "The renewal suggestion for each lease is already decided: ready = offer a renewal, talk_first = settle "
    "what they owe before renewing, review = the manager should decide. Be respectful about tenants."
)


def briefing(org, *, today: date | None = None) -> dict:
    today = today or timezone.localdate()
    ccy = org.currency
    s = org_summary(org, today)
    due = renewals(org, days=60, today=today)
    debts = arrears_by_lease(org, today)[:5]
    from apps.properties.models import Unit

    vacant = list(
        Unit.objects.filter(property__organization=org, status="vacant")
        .select_related("property")
        .values_list("label", "property__name")[:10]
    )
    facts = {
        "today": today.isoformat(),
        "units": s["units"],
        "occupied_units": s["occupied_units"],
        "vacant_units": [f"{u}, {p}" for u, p in vacant],
        "overdue_total": format_money(s["overdue_amount"], ccy),
        "due_next_30_days": format_money(s["due_next_30_days"], ccy),
        "largest_debts": [
            {
                "tenant": d["tenant__full_name"],
                "unit": f"{d['unit__label']}, {d['unit__property__name']}",
                "owed": format_money(d["owed"], ccy),
                "days_overdue": d["days_overdue"],
            }
            for d in debts
        ],
        "renewals_next_60_days": [
            {
                "tenant": r["tenant_name"],
                "unit": f"{r['unit']}, {r['property']}",
                "lease_ends": r["end_date"].isoformat(),
                "days_left": r["days_left"],
                "owes": format_money(r["owed"], ccy) if r["owed"] else "nothing",
                "suggestion": r["suggestion"],
                "notice_sent": bool(r["last_notice_at"]),
            }
            for r in due
        ],
    }
    out = None
    if s["units"]:
        out = ai.structured(
            purpose="tenancy_briefing",
            system=BRIEFING_SYSTEM,
            data=facts,
            schema=BRIEFING_SCHEMA,
            organization=org,
        )
    if out:
        allowed = ai.numbers_in(facts)
        pieces = [out["summary"], *out["priorities"][:5]]
        if all(ai.numbers_ok(p, allowed) for p in pieces):
            return {
                "facts": facts,
                "summary": out["summary"],
                "priorities": out["priorities"][:5],
                "written_by": "ai",
            }
    return {"facts": facts, **_template_briefing(facts), "written_by": "template"}


def _template_briefing(f: dict) -> dict:
    summary = _t(
        "%(occupied)s of %(units)s units are let. %(overdue)s is overdue; "
        "%(due)s falls due in the next 30 days."
    ) % {
        "occupied": f["occupied_units"],
        "units": f["units"],
        "overdue": f["overdue_total"],
        "due": f["due_next_30_days"],
    }
    priorities = [
        _t("Chase %(tenant)s (%(unit)s): %(owed)s, %(days)s days overdue.")
        % {"tenant": d["tenant"], "unit": d["unit"], "owed": d["owed"], "days": d["days_overdue"]}
        for d in f["largest_debts"][:3]
    ]
    priorities += [
        _t("Start renewal talks with %(tenant)s (%(unit)s): the lease ends %(end)s.")
        % {"tenant": r["tenant"], "unit": r["unit"], "end": r["lease_ends"]}
        for r in f["renewals_next_60_days"]
        if not r["notice_sent"]
    ][:2]
    return {"summary": summary, "priorities": priorities[:5]}


# ---- Renewal notice: AI drafts, a person sends ------------------------------------------------------

NOTICE_SCHEMA = {
    "type": "object",
    "properties": {
        "message": {"type": "string", "description": "The SMS to the tenant, under 600 characters"}
    },
    "required": ["message"],
    "additionalProperties": False,
}
NOTICE_SYSTEM = (
    "You draft a short, warm, professional SMS from a Nigerian landlord or property manager to a tenant "
    "about their lease, which ends soon. Use the tenant's first name. Say when the lease ends, and if a "
    "renewal rent is given, offer to renew at that rent per period; if they owe money, mention politely "
    "that it should be settled. Ask them to reply or call to confirm. Use only the facts given; never "
    "invent amounts, dates or terms. Write amounts with 'NGN' (not the naira sign) because this goes by "
    "SMS. Under 600 characters."
)
FREQ_WORD = {
    "monthly": "per month",
    "quarterly": "every 3 months",
    "biannual": "every 6 months",
    "annual": "per year",
}


def _notice_facts(lease: Lease, proposed_rent: int | None, today: date) -> dict:
    owing = next((r for r in arrears_by_lease(lease.organization, today) if r["lease_id"] == lease.pk), None)
    ccy, per = lease.currency, FREQ_WORD[lease.rent_frequency]
    return {
        "tenant_first_name": lease.tenant.full_name.split()[0] if lease.tenant.full_name else "",
        "landlord": lease.organization.name,
        "unit": f"{lease.unit.label}, {lease.unit.property.name}",
        "lease_ends": f"{lease.end_date:%d %B %Y}",
        "current_rent": f"{format_money(lease.rent_amount, ccy, plain=True)} {per}",
        "renewal_rent": (f"{format_money(proposed_rent, ccy, plain=True)} {per}" if proposed_rent else None),
        "owes": format_money(owing["owed"], ccy, plain=True) if owing else None,
    }


def _template_notice(f: dict) -> str:
    text = _t("Hello %(name)s, your lease for %(unit)s ends on %(end)s.") % {
        "name": f["tenant_first_name"],
        "unit": f["unit"],
        "end": f["lease_ends"],
    }
    if f["renewal_rent"]:
        text += " " + _t("We'd be glad to renew at %(rent)s.") % {"rent": f["renewal_rent"]}
    else:
        text += " " + _t("Please let us know if you would like to renew.")
    if f["owes"]:
        text += " " + _t("There is %(owed)s outstanding; please settle it before renewal.") % {
            "owed": f["owes"]
        }
    return text + " " + _t("Kindly reply or call to confirm. - %(org)s") % {"org": f["landlord"]}


def draft_notice(lease: Lease, *, proposed_rent: int | None = None, today: date | None = None) -> dict:
    today = today or timezone.localdate()
    f = _notice_facts(lease, proposed_rent, today)
    out = ai.structured(
        purpose="renewal_notice",
        system=NOTICE_SYSTEM,
        data=f,
        schema=NOTICE_SCHEMA,
        organization=lease.organization,
    )
    if out:
        msg = " ".join(out["message"].split())
        if 20 <= len(msg) <= 600 and ai.numbers_ok(msg, ai.numbers_in(f)) and f["tenant_first_name"] in msg:
            return {"message": msg, "written_by": "ai"}
    return {"message": _template_notice(f), "written_by": "template"}


def send_notice(
    lease: Lease, *, by, message: str, proposed_rent: int | None = None, drafted_by_ai: bool = False
) -> RenewalNotice:
    from rest_framework import serializers

    message = " ".join((message or "").split())
    if not 10 <= len(message) <= 640:
        raise serializers.ValidationError({"message": [_t("Write a message of 10 to 640 characters.")]})
    if lease.status != Lease.Status.ACTIVE:
        raise serializers.ValidationError({"lease": [_t("Only active leases can get a renewal notice.")]})
    notice = RenewalNotice.objects.create(
        lease=lease, sent_by=by, message=message, proposed_rent=proposed_rent, drafted_by_ai=drafted_by_ai
    )
    notify(
        to=lease.tenant.phone_number,
        body=message,
        kind="renewal_notice",
        user=lease.tenant.user,
        organization=lease.organization,
    )
    return notice


def weekly_renewal_heads_up(*, today: date | None = None) -> int:
    """Monday: owners and managers hear which leases end in the next 30 days and have had no notice yet."""
    from apps.notifications.services import push_or_sms
    from apps.orgs.models import Membership, Organization

    sent = 0
    for org in Organization.objects.filter(is_active=True):
        due = [r for r in renewals(org, days=30, today=today) if not r["last_notice_at"]]
        if not due:
            continue
        names = ", ".join(f"{r['tenant_name']} ({r['unit']})" for r in due[:3])
        more = len(due) - 3
        body = _t("Leases ending in 30 days with no renewal notice yet: %(names)s") % {"names": names}
        if more > 0:
            body += " " + _t("and %(n)s more.") % {"n": more}
        people = [
            (m.user, m.user.phone_number)
            for m in Membership.objects.filter(
                organization=org, status="active", role__in=("owner", "manager"), user__isnull=False
            ).select_related("user")
        ]
        push_or_sms(
            recipients=people,
            title=_t("%(count)s leases end soon") % {"count": len(due)},
            body=body,
            kind="renewals_due",
            data={"type": "renewals", "org": str(org.pk)},
            sms="never",
            organization=org,
        )
        sent += 1
    return sent
