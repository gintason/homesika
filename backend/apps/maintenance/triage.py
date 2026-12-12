"""
AI maintenance assistant: a resident describes a fault in their own words; Homesika suggests the trade
(category), how urgent it is and a short title, so the request reaches the right artisan sooner.

Fixed rules run first and always set a floor: anything that sounds dangerous (gas, fire, sparks, live
wires, flooding) is an emergency whatever the AI says, and the person is told what to do to stay safe.
The AI reads the description as data and may pick a better trade, raise the priority (never lower it)
and write a clearer title. If the AI is unavailable, the rules' result is used. The person can always
change the suggestion before sending.
"""

import re

from apps.artisans.models import Trade
from apps.assistant import ai

from .models import Ticket

P = Ticket.Priority
LEVELS = [P.LOW, P.NORMAL, P.URGENT, P.EMERGENCY]

# (trade, words). First match wins, so the more specific trades come first.
TRADE_RULES = [
    (Trade.AC, r"\b(a/?c|air ?con|aircon|air condition\w*|split unit)\b"),
    (Trade.GENERATOR, r"\b(generator|gen|genset|i-?better-?pass-?my-?neighbour|inverter)\b"),
    (Trade.APPLIANCE, r"\b(fridge|freezer|washing machine|cooker|oven|microwave|water heater|heater)\b"),
    (Trade.ROOFING, r"\b(roof|ceiling|gutter)\b"),
    (
        Trade.PLUMBING,
        r"\b(leak\w*|pipe|tap|toilet|wc|sink|drain|sewage|soakaway|water|shower|cistern|flood\w*|"
        r"borehole|pumping machine|overhead tank)\b",
    ),
    (
        Trade.ELECTRICAL,
        r"\b(socket|switch|wire|wiring|light|bulb|power|electric\w*|nepa|phcn|meter|fuse|"
        r"breaker|spark\w*|shock)\b",
    ),
    (Trade.LOCKSMITH, r"\b(lock|key|keys|padlock)\b"),
    (Trade.WELDING, r"\b(gate|burglar\w*|iron|weld\w*)\b"),
    (Trade.CARPENTRY, r"\b(door|window|wardrobe|cabinet|hinge|frame)\b"),
    (Trade.TILING, r"\b(tile|tiles|floor|crack\w*|plaster)\b"),
    (Trade.PAINTING, r"\b(paint\w*|peeling|damp|mould|mold)\b"),
    (Trade.PEST, r"\b(rat|rats|cockroach\w*|termite\w*|ants|bed ?bugs?|mosquito\w*|snake)\b"),
    (Trade.CLEANING, r"\b(clean\w*|dirt\w*|refuse|waste)\b"),
]
# Danger: an emergency whatever else is said, with what to do now.
DANGER_RULES = [
    (
        r"\b(gas (leak|smell)|smell(s|ing)? (of )?gas|cylinder leak\w*)\b",
        "Turn off the gas cylinder if you safely can, open the windows, don't switch anything on or off, and "
        "get everyone outside.",
    ),
    (
        r"\b(fire|smoke|burning smell|smell(s|ing)? burning|on fire)\b",
        "If there is fire or smoke, get everyone out and call 112.",
    ),
    (
        r"\b(spark\w*|naked wire|live wire|exposed wire|shock(ed|ing)?|electrocut\w*)\b",
        "Don't touch it. Switch off the power at the main switch or breaker if you safely can, and keep "
        "children away.",
    ),
    (
        r"\b(flood\w*|burst pipe|water everywhere|sewage (overflow\w*|everywhere))\b",
        "Turn off the main water valve if you can, and keep away from sockets and wires near the water.",
    ),
    (
        r"\b(ceiling (fell|falling|collaps\w*)|collaps\w*|wall crack\w* (badly|wide))\b",
        "Keep everyone away from that area until it has been checked.",
    ),
]
URGENT_WORDS = (
    r"\b(no water|no light|no power|blocked toilet|toilet (is )?blocked|can'?t lock|cannot lock|"
    r"won'?t lock|leak\w*|broken (lock|door|gate)|locked out)\b"
)
LOW_WORDS = r"\b(paint\w*|peeling|small crack|cosmetic|squeak\w*|when (you|you're|it's) convenient|no rush)\b"


def rules(text: str) -> dict:
    low = (text or "").lower()
    category = next((t for t, pattern in TRADE_RULES if re.search(pattern, low)), Trade.OTHER)
    danger = next((tip for pattern, tip in DANGER_RULES if re.search(pattern, low)), "")
    if danger:
        priority = P.EMERGENCY
    elif re.search(URGENT_WORDS, low):
        priority = P.URGENT
    elif re.search(LOW_WORDS, low):
        priority = P.LOW
    else:
        priority = P.NORMAL
    title = " ".join((text or "").split())[:60].rstrip(" ,.")
    return {
        "category": category,
        "priority": priority,
        "title": title,
        "danger": bool(danger),
        "safety_tip": danger,
    }


SCHEMA = {
    "type": "object",
    "properties": {
        "category": {"type": "string", "enum": [c for c, _l in Trade.choices]},
        "priority": {"type": "string", "enum": [p for p, _l in P.choices]},
        "title": {"type": "string", "description": "Short title for the artisan, under 60 characters"},
    },
    "required": ["category", "priority", "title"],
    "additionalProperties": False,
}
SYSTEM = (
    "You sort repair requests from tenants and estate residents in Nigeria. Pick the trade that should fix "
    "it, how urgent it is (emergency = danger to people or serious damage now, like gas, fire, sparks or "
    "flooding; urgent = no water, no power, a blocked toilet, a door that won't lock, an active leak; "
    "normal = needs fixing soon; low = cosmetic or can wait), and write a short, plain title an artisan "
    "would understand (e.g. 'Kitchen sink pipe leaking'). Descriptions may be in English or Nigerian Pidgin."
)


def suggest(text: str, *, organization=None) -> dict:
    """The suggestion shown to the person (and used when they don't pick a category themselves)."""
    base = rules(text)
    out = ai.structured(
        purpose="repair_triage",
        system=SYSTEM,
        data={"description": text[:2000]},
        schema=SCHEMA,
        organization=organization,
    )
    if out is None:
        return {**base, "suggested_by": "rules"}
    title = " ".join(out["title"].split())[:60] or base["title"]
    priority = max(base["priority"], out["priority"], key=LEVELS.index)  # never below the rules
    return {**base, "category": out["category"], "priority": priority, "title": title, "suggested_by": "ai"}
