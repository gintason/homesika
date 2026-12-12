"""
Income and expenditure report for a landlord's portfolio, one property, or an estate, over a month, a
quarter or a year. Everything is computed from records (cash basis: money received and money spent in
the period). Amounts are minor units (kobo) here.

AI financial reporting: the AI reads the computed figures (never the raw records) and writes a short
commentary for the owner or the estate's residents' association. Its text is used only if every number
in it appears in the figures; otherwise a plain template commentary is used.
"""

import calendar
import re
from dataclasses import dataclass
from datetime import date, timedelta

from django.db.models import Sum
from django.utils.translation import gettext as _t
from rest_framework import serializers

from apps.assistant import ai
from apps.core.money import format_money
from apps.leasing.models import Charge
from apps.payments.models import Allocation, Payment

from .models import Expense


@dataclass(frozen=True)
class Span:
    start: date
    end: date
    label: str

    def previous(self) -> "Span":
        days = (self.end - self.start).days + 1
        end = self.start - timedelta(days=1)
        if self.start.day == 1 and self.end.day == calendar.monthrange(self.end.year, self.end.month)[1]:
            months = (self.end.year - self.start.year) * 12 + self.end.month - self.start.month + 1
            y, m = self.start.year, self.start.month - months
            while m <= 0:
                m, y = m + 12, y - 1
            start = date(y, m, 1)
            return Span(start, end, _t("previous period"))
        return Span(end - timedelta(days=days - 1), end, _t("previous period"))


def parse_period(value: str, today: date) -> Span:
    """'2026-10' (a month), '2026-Q3' (a quarter) or '2026' (a year). Default: last full month."""
    value = (value or "").strip().upper()
    if not value:
        first = today.replace(day=1)
        last = first - timedelta(days=1)
        value = f"{last:%Y-%m}"
    if m := re.fullmatch(r"(\d{4})-(\d{2})", value):
        y, mo = int(m[1]), int(m[2])
        if 1 <= mo <= 12:
            d = date(y, mo, 1)
            return Span(d, date(y, mo, calendar.monthrange(y, mo)[1]), f"{d:%B %Y}")
    if m := re.fullmatch(r"(\d{4})-Q([1-4])", value):
        y, q = int(m[1]), int(m[2])
        start = date(y, 3 * q - 2, 1)
        end_month = 3 * q
        return Span(start, date(y, end_month, calendar.monthrange(y, end_month)[1]), f"Q{q} {y}")
    if re.fullmatch(r"\d{4}", value):
        y = int(value)
        return Span(date(y, 1, 1), date(y, 12, 31), str(y))
    raise serializers.ValidationError(
        {"period": [_t("Use a month (2026-10), a quarter (2026-Q3) or a year (2026).")]}
    )


def _scope(org, *, estate=None, property_id=None):
    prop = estate.property_id if estate else property_id
    allocations = Allocation.objects.filter(
        payment__organization=org, payment__status=Payment.Status.SUCCEEDED
    )
    charges = Charge.objects.filter(organization=org).exclude(
        status__in=(Charge.Status.VOID, Charge.Status.WAIVED)
    )
    expenses = Expense.objects.filter(organization=org)
    if prop:
        allocations = allocations.filter(charge__unit__property_id=prop)
        charges = charges.filter(unit__property_id=prop)
        expenses = expenses.filter(property_id=prop)
    return allocations, charges, expenses, prop


def _income_line(a) -> str:
    """What a payment was for: dues by plan name, otherwise the charge kind."""
    link = getattr(a.charge, "dues_link", None)
    if link is not None:
        return link.plan.name
    return str(a.charge.get_kind_display())


def figures(org, span: Span, *, estate=None, property_id=None) -> dict:
    allocations, charges, expenses, prop = _scope(org, estate=estate, property_id=property_id)
    rng = (span.start, span.end)
    paid = allocations.filter(payment__paid_at__date__range=rng).select_related("charge__dues_link__plan")
    income: dict[str, int] = {}
    for a in paid:
        line = _income_line(a)
        income[line] = income.get(line, 0) + a.amount
    unallocated = 0
    if not prop:
        unallocated = (
            Payment.objects.filter(
                organization=org, status=Payment.Status.SUCCEEDED, paid_at__date__range=rng
            ).aggregate(s=Sum("unallocated_amount"))["s"]
            or 0
        )
        if unallocated:
            income[_t("Paid in advance (not yet matched to a bill)")] = unallocated
    spent = {
        str(dict(Expense.Category.choices)[row["category"]]): row["total"]
        for row in expenses.filter(spent_on__range=rng).values("category").annotate(total=Sum("amount"))
    }
    billed_qs = charges.filter(due_date__range=rng)
    billed = billed_qs.aggregate(s=Sum("amount"))["s"] or 0
    billed_paid = allocations.filter(charge__in=billed_qs).aggregate(s=Sum("amount"))["s"] or 0
    outstanding = sum(
        c.balance for c in charges.filter(status__in=Charge.OUTSTANDING, due_date__lte=span.end)
    )
    total_in, total_out = sum(income.values()), sum(spent.values())
    return {
        "income": dict(sorted(income.items(), key=lambda kv: -kv[1])),
        "expenditure": dict(sorted(spent.items(), key=lambda kv: -kv[1])),
        "total_income": total_in,
        "total_expenditure": total_out,
        "surplus": total_in - total_out,
        "billed_in_period": billed,
        "billed_paid_so_far": billed_paid,
        "collection_rate": round(100 * billed_paid / billed, 1) if billed else None,
        "outstanding_at_end": outstanding,
    }


def build(org, span: Span, *, estate=None, property_id=None) -> dict:
    now = figures(org, span, estate=estate, property_id=property_id)
    prev_span = span.previous()
    prev = figures(org, prev_span, estate=estate, property_id=property_id)
    return {
        "organization": org.name,
        "scope": estate.name if estate else None,
        "period": {"start": span.start, "end": span.end, "label": span.label},
        "previous_period": {"start": prev_span.start, "end": prev_span.end},
        "currency": org.currency,
        **now,
        "previous": {k: prev[k] for k in ("total_income", "total_expenditure", "surplus")},
    }


# ---- AI commentary ---------------------------------------------------------------------------------

SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string", "description": "Two or three sentences: the result for the period"},
        "highlights": {"type": "array", "items": {"type": "string"}, "description": "Up to 4 notable points"},
        "watch": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Up to 3 things to keep an eye on",
        },
    },
    "required": ["summary", "highlights", "watch"],
    "additionalProperties": False,
}
SYSTEM = (
    "You write the commentary for an income and expenditure report for a Nigerian landlord, or for an "
    "estate's residents' association, from figures Homesika computed (cash received and spent in the "
    "period). Be plain, factual and brief. Say whether there was a surplus or deficit, the biggest "
    "sources of income and the biggest costs, how it compares with the previous period, and what is still "
    "owed. Use only the amounts, percentages and names given, written exactly as given; don't calculate "
    "new numbers and don't give tax or legal advice."
)


def _readable(r: dict) -> dict:
    """Figures as the AI sees them: amounts already formatted, so it copies rather than computes."""
    ccy = r["currency"]

    def m(v):
        return format_money(v, ccy)

    def change(now, before):
        return None if before == 0 else f"{round(100 * (now - before) / abs(before))}%"

    p = r["previous"]
    return {
        "for": r["scope"] or r["organization"],
        "period": r["period"]["label"],
        "income": {k: m(v) for k, v in r["income"].items()},
        "expenditure": {k: m(v) for k, v in r["expenditure"].items()},
        "total_income": m(r["total_income"]),
        "total_expenditure": m(r["total_expenditure"]),
        "result": ("surplus " if r["surplus"] >= 0 else "deficit ") + m(abs(r["surplus"])),
        "collection_rate_of_bills_due_in_period": f"{r['collection_rate']}%"
        if r["collection_rate"] is not None
        else None,
        "still_owed_at_end_of_period": m(r["outstanding_at_end"]),
        "previous_period": {
            "total_income": m(p["total_income"]),
            "total_expenditure": m(p["total_expenditure"]),
            "income_change": change(r["total_income"], p["total_income"]),
            "expenditure_change": change(r["total_expenditure"], p["total_expenditure"]),
        },
    }


def _template(f: dict) -> dict:
    summary = _t("%(period)s: income %(inc)s, expenditure %(out)s, a %(result)s.") % {
        "period": f["period"],
        "inc": f["total_income"],
        "out": f["total_expenditure"],
        "result": f["result"],
    }
    highlights = []
    if f["income"]:
        k, v = next(iter(f["income"].items()))
        highlights.append(_t("Largest income: %(k)s, %(v)s.") % {"k": k, "v": v})
    if f["expenditure"]:
        k, v = next(iter(f["expenditure"].items()))
        highlights.append(_t("Largest cost: %(k)s, %(v)s.") % {"k": k, "v": v})
    watch = [_t("Still owed at the end of the period: %(v)s.") % {"v": f["still_owed_at_end_of_period"]}]
    return {"summary": summary, "highlights": highlights, "watch": watch}


def commentary(org, report: dict) -> dict:
    facts = _readable(report)
    if report["total_income"] or report["total_expenditure"]:
        out = ai.structured(
            purpose="income_expenditure",
            system=SYSTEM,
            data=facts,
            schema=SCHEMA,
            organization=org,
            max_tokens=1500,
        )
        if out:
            allowed = ai.numbers_in(facts)
            pieces = [out["summary"], *out["highlights"][:4], *out["watch"][:3]]
            if all(ai.numbers_ok(p, allowed) for p in pieces):
                return {
                    "summary": out["summary"],
                    "highlights": out["highlights"][:4],
                    "watch": out["watch"][:3],
                    "written_by": "ai",
                }
    return {**_template(facts), "written_by": "template"}
