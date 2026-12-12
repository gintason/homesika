"""
AI security monitoring. It never touches the panic-alert path: panic alerts go out exactly as before.

* Security reports (non-emergency concerns from residents): fixed rules sort each report at once, and
  anything urgent alerts security and managers straight away. The AI then reads the report (as data, never
  as instructions), writes a one-line summary and a recommended action, and may RAISE the urgency (never
  lower it). If the AI raises it to high or critical, security is alerted then.
* Alert context: for each panic alert, the desk shows what else is known (recent reports near the same
  place, earlier alerts from the same house, the raiser's false alarms), computed from records, no AI.
* Weekly digest: counts computed from records; the AI writes the summary and patterns, and every number in
  its text must come from the counts, or a template summary is used instead.
"""

import logging
import re
from collections import Counter
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from django.utils.translation import gettext as _t

from apps.assistant import ai
from apps.estates.models import Estate, EstateMember
from apps.notifications.services import push_or_sms
from apps.orgs.models import Membership

from .models import PanicAlert, SecurityReport
from .services import STAFF_ROLES, desk_group

logger = logging.getLogger(__name__)
R = SecurityReport
LEVELS = ["low", "medium", "high", "critical"]

# Fixed rules: the first matching group decides the category; the urgency is the highest of the matches.
RULES = [
    (
        R.Category.VIOLENCE,
        "critical",
        r"\b(gun|gunmen|armed|knife|machete|stab|shoot|shot|kidnap|attack|beat(ing)?|"
        r"fight(ing)?|threat|cultist|matchet)",
    ),
    (R.Category.FIRE, "critical", r"\b(fire|smoke|burning|gas leak|smell(s)? gas|explosion)"),
    (
        R.Category.INTRUSION,
        "high",
        r"\b(break(ing)? in|broke in|burgl|climb(ing|ed)? (the )?(fence|wall)|trespass|"
        r"jump(ed|ing)? (the )?(fence|wall)|forced (the )?(door|gate))",
    ),
    (
        R.Category.THEFT,
        "high",
        r"\b(stole|stolen|theft|thief|thieves|rob|snatch|missing (car|bike|generator))",
    ),
    (
        R.Category.SUSPICIOUS,
        "medium",
        r"\b(suspicious|strange (man|men|person|people|car|vehicle)|loiter|"
        r"watching|following|unknown (man|person|car)|hanging around)",
    ),
    (
        R.Category.INFRASTRUCTURE,
        "low",
        r"\b(fence|lights?|street ?lights?|gate|camera|cctv|barrier|lock|wall)\b.*"
        r"\b(broken|down|off|not working|damaged|faulty|spoil(t)?)\b|\bbroken (fence|light|gate|camera|lock)",
    ),
    (R.Category.NOISE, "low", r"\b(noise|noisy|loud|music|party|generator (noise|running))"),
]
DANGER_NOW = re.compile(
    r"\b(now|right now|currently|happening|inside my|at my (door|gate|house)|help)\b", re.I
)


def rules_triage(text: str) -> dict:
    """Fixed-rule first pass: the first matching rule names the category; urgency is the highest matched."""
    low = (text or "").lower()
    hits = [(cat, level) for cat, level, pattern in RULES if re.search(pattern, low)]
    if not hits:
        return {"category": R.Category.OTHER, "urgency": "medium", "danger_now": False}
    urgency = max((level for _c, level in hits), key=LEVELS.index)
    danger = urgency == "critical" or (urgency == "high" and bool(DANGER_NOW.search(low)))
    return {"category": hits[0][0], "urgency": urgency, "danger_now": danger}


def _staff(estate: Estate):
    return [
        (m.user, m.user.phone_number)
        for m in Membership.objects.filter(
            organization=estate.organization, status="active", role__in=STAFF_ROLES, user__isnull=False
        ).select_related("user")
    ]


def _notify_staff(report: SecurityReport) -> None:
    if report.staff_notified_at or LEVELS.index(report.urgency) < LEVELS.index("high"):
        return
    where = f" ({report.where})" if report.where else ""
    push_or_sms(
        recipients=_staff(report.estate),
        title=_t("%(estate)s: %(urgency)s security report")
        % {"estate": report.estate.name, "urgency": report.get_urgency_display()},
        body=f"{report.get_category_display()}{where}: {(report.summary or report.description)[:140]}",
        kind="security_report",
        data={"type": "security_report", "report": str(report.pk), "org": str(report.estate.organization_id)},
        sms="always" if report.urgency == "critical" else "fallback",
        organization=report.estate.organization,
    )
    SecurityReport.objects.filter(pk=report.pk).update(staff_notified_at=timezone.now())
    report.staff_notified_at = timezone.now()


def _broadcast(report: SecurityReport, event: str) -> None:
    from asgiref.sync import async_to_sync
    from channels.layers import get_channel_layer

    layer = get_channel_layer()
    if layer is None:
        return
    try:
        async_to_sync(layer.group_send)(
            desk_group(report.estate_id),
            {
                "type": "desk.event",
                "event": event,
                "alert": {
                    "id": str(report.pk),
                    "kind": "report",
                    "urgency": report.urgency,
                    "category": report.category,
                    "summary": report.summary or report.description[:140],
                    "where": report.where,
                },
            },
        )
    except Exception:  # noqa: BLE001 - the desk also polls
        logger.exception("Desk broadcast failed for report %s", report.pk)


def submit(*, user, estate: Estate, description: str, where: str = "") -> SecurityReport:
    from rest_framework import serializers

    member = EstateMember.objects.filter(
        estate=estate, user=user, status=EstateMember.Status.APPROVED
    ).first()
    is_staff = Membership.objects.filter(
        organization=estate.organization, user=user, status="active", role__in=STAFF_ROLES
    ).exists()
    if member is None and not is_staff:
        raise serializers.ValidationError(
            {"estate": [_t("Only verified residents and staff can report here.")]}
        )
    description = " ".join((description or "").split())
    if len(description) < 10:
        raise serializers.ValidationError(
            {"description": [_t("Tell us a little more: what, where and when.")]}
        )
    first = rules_triage(f"{description} {where}")
    report = SecurityReport.objects.create(
        estate=estate,
        reporter=user,
        member=member,
        description=description[:1000],
        where=where.strip()[:200],
        **first,
    )
    _notify_staff(report)  # urgent by the rules: security hears at once, before any AI
    transaction.on_commit(lambda: _after_submit(report.pk))
    return report


def _after_submit(report_id) -> None:
    from . import tasks

    report = SecurityReport.objects.select_related("estate").get(pk=report_id)
    _broadcast(report, "report.new")
    tasks.triage_report.apply_async(args=[str(report_id)], queue="default")


TRIAGE_SCHEMA = {
    "type": "object",
    "properties": {
        "category": {"type": "string", "enum": [c for c, _l in R.Category.choices]},
        "urgency": {"type": "string", "enum": LEVELS},
        "danger_now": {"type": "boolean", "description": "Someone may be in danger at this moment"},
        "summary": {"type": "string", "description": "One sentence for the security desk, plain English"},
        "recommended_action": {
            "type": "string",
            "description": "One short instruction for the guard on duty",
        },
    },
    "required": ["category", "urgency", "danger_now", "summary", "recommended_action"],
    "additionalProperties": False,
}
TRIAGE_SYSTEM = (
    "You sort security reports that residents of a gated estate in Nigeria send to the estate's security "
    "desk. Choose the category and urgency: critical = someone may be hurt or in danger now (weapons, "
    "attack, fire, kidnapping); high = a crime happening or just happened, or a break-in; medium = "
    "suspicious activity worth checking soon; low = maintenance (broken light, fence) or noise. Write a "
    'one-sentence summary and one short practical action for the guard on duty (e.g. "Send a guard to '
    'Gate 1 to check and report back"). Never tell anyone to confront armed people; for danger, advise '
    "calling the police (112) and keeping residents safe. Reports may be in English or Nigerian Pidgin."
)


def triage(report_id) -> SecurityReport:
    report = SecurityReport.objects.select_related("estate__organization").get(pk=report_id)
    out = ai.structured(
        purpose="security_triage",
        system=TRIAGE_SYSTEM,
        data={"report": report.description, "where": report.where, "estate": report.estate.name},
        schema=TRIAGE_SCHEMA,
        organization=report.estate.organization,
    )
    if out is None:
        return report  # the rules' result stands
    urgency = max(report.urgency, out["urgency"], key=LEVELS.index)  # the AI can raise, never lower
    report.category = out["category"] if report.category == R.Category.OTHER else report.category
    report.urgency, report.danger_now = urgency, report.danger_now or out["danger_now"]
    report.summary, report.recommended_action = out["summary"][:300], out["recommended_action"][:300]
    report.triaged_by = "ai"
    report.save(
        update_fields=[
            "category",
            "urgency",
            "danger_now",
            "summary",
            "recommended_action",
            "triaged_by",
            "updated_at",
        ]
    )
    _notify_staff(report)  # newly urgent after the AI read it
    _broadcast(report, "report.updated")
    return report


def handle(report: SecurityReport, *, by, status: str, note: str = "") -> SecurityReport:
    from rest_framework import serializers

    if status not in (R.Status.ACKNOWLEDGED, R.Status.RESOLVED, R.Status.DISMISSED):
        raise serializers.ValidationError({"status": [_t("Choose seen, resolved or dismissed.")]})
    if status != R.Status.ACKNOWLEDGED and not note.strip():
        raise serializers.ValidationError({"note": [_t("Write what was done, for the record.")]})
    report.status, report.handled_by, report.handled_at = status, by, timezone.now()
    report.note = note.strip()[:500] or report.note
    report.save(update_fields=["status", "handled_by", "handled_at", "note", "updated_at"])
    _broadcast(report, "report.updated")
    return report


# ---- Context for a panic alert (no AI) -----------------------------------------------------------------


def alert_context(alert: PanicAlert) -> dict:
    since = alert.created_at - timedelta(hours=24)
    reports = SecurityReport.objects.filter(
        estate_id=alert.estate_id, created_at__gte=since, created_at__lte=alert.created_at
    ).exclude(status=R.Status.DISMISSED)
    earlier = PanicAlert.objects.filter(
        estate_id=alert.estate_id,
        created_at__gte=alert.created_at - timedelta(days=30),
        created_at__lt=alert.created_at,
    ).exclude(kind="drill")
    if alert.member_id and alert.member.unit_id:
        earlier = earlier.filter(member__unit_id=alert.member.unit_id)
    elif alert.member_id:
        earlier = earlier.filter(member_id=alert.member_id)
    else:
        earlier = earlier.none()
    return {
        "recent_reports": [
            {
                "category": r.get_category_display(),
                "urgency": r.urgency,
                "where": r.where,
                "summary": r.summary or r.description[:140],
                "at": r.created_at,
            }
            for r in reports.order_by("-created_at")[:5]
        ],
        "earlier_alerts_same_house_30d": earlier.count(),
    }


# ---- Weekly digest ------------------------------------------------------------------------------------

DIGEST_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string", "description": "Two or three sentences for the estate office"},
        "patterns": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Up to 3 patterns worth noting",
        },
        "suggestions": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Up to 3 practical steps",
        },
    },
    "required": ["summary", "patterns", "suggestions"],
    "additionalProperties": False,
}
DIGEST_SYSTEM = """You write a short weekly security summary for the office of a gated estate in Nigeria, \
from counts Homesika computed. Use only the numbers given; don't invent any. Be calm and practical. Point \
out patterns (times of day, places, repeated reports, false alarms) and suggest up to three practical \
steps (e.g. more patrols at Gate 1 between 10pm and 2am, fix the broken light behind Block C)."""


def _block(hour: int) -> str:
    start = hour // 4 * 4
    return f"{start:02d}:00-{start + 4:02d}:00"


def digest(estate: Estate, *, days: int = 7) -> dict:
    now = timezone.now()
    since = now - timedelta(days=days)
    alerts = list(PanicAlert.objects.filter(estate=estate, created_at__gte=since).exclude(kind="drill"))
    reports = list(SecurityReport.objects.filter(estate=estate, created_at__gte=since))
    hours = Counter(_block(timezone.localtime(x.created_at).hour) for x in [*alerts, *reports])
    places = Counter(r.where.strip().lower() for r in reports if r.where.strip())
    facts = {
        "days": days,
        "alerts": len(alerts),
        "alerts_by_kind": dict(Counter(a.get_kind_display() for a in alerts)),
        "false_alarms": sum(1 for a in alerts if a.status == PanicAlert.Status.FALSE_ALARM),
        "alerts_open": sum(1 for a in alerts if a.is_open),
        "reports": len(reports),
        "reports_by_category": dict(Counter(r.get_category_display() for r in reports)),
        "reports_urgent": sum(1 for r in reports if r.urgency in ("high", "critical")),
        "reports_open": sum(1 for r in reports if r.status in (R.Status.OPEN, R.Status.ACKNOWLEDGED)),
        "busiest_time": hours.most_common(1)[0][0] if hours else None,
        "repeated_places": {p: n for p, n in places.items() if n >= 2},
    }
    text = None
    if alerts or reports:
        out = ai.structured(
            purpose="security_digest",
            system=DIGEST_SYSTEM,
            data=facts,
            schema=DIGEST_SCHEMA,
            organization=estate.organization,
        )
        if out:
            allowed = ai.numbers_in(facts)
            pieces = [out["summary"], *out["patterns"][:3], *out["suggestions"][:3]]
            if all(ai.numbers_ok(p, allowed) for p in pieces):
                text = {
                    "summary": out["summary"],
                    "patterns": out["patterns"][:3],
                    "suggestions": out["suggestions"][:3],
                    "written_by": "ai",
                }
    if text is None:
        summary = _t(
            "In the last %(days)s days: %(alerts)s panic alerts (%(false)s false alarms) and %(reports)s "
            "security reports, %(urgent)s of them urgent."
        ) % {
            "days": days,
            "alerts": facts["alerts"],
            "false": facts["false_alarms"],
            "reports": facts["reports"],
            "urgent": facts["reports_urgent"],
        }
        patterns = []
        if facts["busiest_time"]:
            patterns.append(_t("Most activity between %(t)s.") % {"t": facts["busiest_time"]})
        patterns += [
            _t("%(n)s reports at %(p)s.") % {"n": n, "p": p} for p, n in facts["repeated_places"].items()
        ][:2]
        text = {"summary": summary, "patterns": patterns, "suggestions": [], "written_by": "template"}
    return {"facts": facts, **text}


MANAGER_ROLES = ("owner", "manager", "estate_admin")


def send_weekly_digests() -> int:
    """Each estate with activity last week: the summary goes to its managers by push (never SMS)."""
    sent = 0
    for estate in Estate.objects.select_related("organization").filter(organization__is_active=True):
        d = digest(estate)
        if not d["facts"]["alerts"] and not d["facts"]["reports"]:
            continue
        people = [
            (m.user, m.user.phone_number)
            for m in Membership.objects.filter(
                organization=estate.organization, status="active", role__in=MANAGER_ROLES, user__isnull=False
            ).select_related("user")
        ]
        push_or_sms(
            recipients=people,
            title=_t("%(estate)s: security this week") % {"estate": estate.name},
            body=d["summary"][:200],
            kind="security_digest",
            data={"type": "security_digest", "estate": str(estate.pk), "org": str(estate.organization_id)},
            sms="never",
            organization=estate.organization,
        )
        sent += 1
    return sent
