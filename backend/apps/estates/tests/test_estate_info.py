import pytest
from django.urls import reverse

from apps.assistant import tools
from apps.assistant.principal import for_user
from apps.estates import services
from apps.estates.models import DuesPlan, EstateInfo
from apps.estates.tests.test_estates import as_, org_url, staff
from conftest import make_user

pytestmark = pytest.mark.django_db


@pytest.fixture
def estate(org, user):
    e = services.create_estate(org=org, by=user, name="Palm Grove Estate", address="1 Palm Ave")
    services.add_houses(e, ["A1"])
    return e


@pytest.fixture
def resident(estate, user):
    u = make_user(phone="+2348031112222", first="Ngozi")
    return services.approve(services.join(user=u, code=estate.join_code, house="A1"), by=user)


def test_office_manages_info_and_residents_read_published(api_client, org, user, estate, resident):
    r = as_(api_client, user).post(
        org_url("estate-info-list", org),
        {
            "estate": str(estate.pk),
            "category": "services",
            "title": "Refuse collection",
            "body": "Waste is collected on Tuesdays and Fridays before 9am. Bag it and leave it at the gate.",
        },
        format="json",
    )
    assert r.status_code == 201, r.data
    api_client.post(
        org_url("estate-info-list", org),
        {"estate": str(estate.pk), "title": "Draft rule", "body": "Not yet agreed", "is_published": False},
        format="json",
    )
    assert len(api_client.get(org_url("estate-info-list", org), {"estate": str(estate.pk)}).data) == 2
    mine = as_(api_client, resident.user).get(reverse("v1:my-estate-info"), {"estate": str(estate.pk)})
    assert [e["title"] for e in mine.data] == ["Refuse collection"]
    guard = staff(org, "security", "+2348030000009")
    assert as_(api_client, guard).post(org_url("estate-info-list", org), {}, format="json").status_code == 403


def test_search_and_assistant_tool(estate, resident, user):
    EstateInfo.objects.create(
        estate=estate,
        category="services",
        title="Refuse collection",
        body="Waste is collected on Tuesdays and Fridays.",
    )
    EstateInfo.objects.create(
        estate=estate, category="rules", title="Noise", body="No loud music after 10pm on weekdays."
    )
    EstateInfo.objects.create(
        estate=estate,
        category="security",
        title="Gate hours",
        body="The main gate closes at 11pm. Residents use the side gate with their tag.",
    )
    DuesPlan.objects.create(estate=estate, name="Security levy", amount=15_000_00, start_date="2026-01-01")
    assert [e.title for e in services.search_info(estate, "when is waste collected?")] == [
        "Refuse collection"
    ]
    assert services.search_info(estate, "what time does the gate close")[0].title == "Gate hours"
    assert len(services.search_info(estate, "xyz qqq")) == 3  # nothing matches: the model reads them all
    out = tools.estate_info(for_user(resident.user), None, None, "Abeg, when dem dey carry waste?")
    assert out["entries"][0]["title"] == "Refuse collection"
    assert out["dues_plans"] == [{"name": "Security levy", "amount": "15000.00", "how_often": "Monthly"}]
    names = {t.name for t in tools.for_principal(for_user(resident.user))}
    assert "estate_info" in names
