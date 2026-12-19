"""Security hardening guards (see docs/SECURITY_AUDIT.md)."""

import importlib
import os
import sys

import pytest
from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ImproperlyConfigured
from django.test import override_settings
from rest_framework.test import APIClient

PROD_ENV = {
    "DATABASE_URL": "sqlite:///:memory:",
    "ENVIRONMENT": "production",
    "PAYMENT_GATEWAYS": "paystack",
    "ASSISTANT_PROVIDER": "anthropic",
    "WHATSAPP_PROVIDER": "off",
    "BILLS_PROVIDERS": "vtung",
    "ID_VERIFICATION_PROVIDER": "manual",
    "PUSH_PROVIDER": "expo",
    "DJANGO_ALLOWED_HOSTS": "x",
}


def _load_production(monkeypatch, secret):
    for k, v in {**PROD_ENV, "DJANGO_SECRET_KEY": secret}.items():
        monkeypatch.setitem(os.environ, k, v)
    import config.settings.base as base

    importlib.reload(base)
    monkeypatch.delitem(sys.modules, "config.settings.production", raising=False)
    try:
        return importlib.import_module("config.settings.production")
    finally:
        monkeypatch.delitem(sys.modules, "config.settings.production", raising=False)


@override_settings()
@pytest.mark.parametrize("secret", ["change-me", "short-key", "x" * 60, "change-me-" + "a1B2c3D4" * 6])
def test_production_refuses_weak_secret_key(monkeypatch, secret):
    with pytest.raises(ImproperlyConfigured, match="DJANGO_SECRET_KEY"):
        _load_production(monkeypatch, secret)


@override_settings()
def test_production_accepts_strong_secret_key(monkeypatch):
    mod = _load_production(monkeypatch, "Zq3-vT8_pL1xR6nW0cY5bJ7mK2sH9dF4gA")  # 34 random-looking chars
    assert mod.SECRET_KEY.startswith("Zq3")


def test_default_throttles_are_enabled():
    classes = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_CLASSES"]
    assert "rest_framework.throttling.AnonRateThrottle" in classes
    assert "rest_framework.throttling.UserRateThrottle" in classes


@pytest.mark.django_db
def test_public_bill_status_is_rate_limited(settings):
    cache.clear()
    settings.REST_FRAMEWORK = {
        **settings.REST_FRAMEWORK,
        "DEFAULT_THROTTLE_RATES": {**settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"], "bills": "3/min"},
    }
    from rest_framework.settings import api_settings
    from rest_framework.throttling import SimpleRateThrottle

    api_settings.reload()
    SimpleRateThrottle.THROTTLE_RATES = api_settings.DEFAULT_THROTTLE_RATES
    try:
        client = APIClient()
        codes = [client.get("/api/v1/bills/NOPE/status/").status_code for _ in range(4)]
        assert codes[:3] == [404, 404, 404]
        assert codes[3] == 429
    finally:
        cache.clear()
        api_settings.reload()
        SimpleRateThrottle.THROTTLE_RATES = api_settings.DEFAULT_THROTTLE_RATES


@pytest.mark.parametrize(
    "value", ["NaN", "sNaN", "Infinity", "-Infinity", "1e30", "1000000000000.01", "9" * 40]
)
def test_money_field_rejects_hostile_values_with_400_not_500(value):
    from rest_framework import serializers as drf

    from apps.core.serializers import MoneyField

    field = MoneyField(allow_zero=False)
    with pytest.raises(drf.ValidationError):
        field.run_validation(value)


@pytest.mark.parametrize(
    ("value", "minor"), [("1500.50", 150050), ("1,000", 100000), ("1000000000000", 10**14)]
)
def test_money_field_still_accepts_real_amounts(value, minor):
    from apps.core.serializers import MoneyField

    assert MoneyField(allow_zero=False).run_validation(value) == minor


@pytest.mark.parametrize("value", ["-1", "0", "0.001"])
def test_money_field_keeps_rejecting_negative_zero_and_sub_kobo(value):
    from rest_framework import serializers as drf

    from apps.core.serializers import MoneyField

    with pytest.raises(drf.ValidationError):
        MoneyField(allow_zero=False).run_validation(value)
