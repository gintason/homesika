import pytest

from apps.assistant import ai, llm
from apps.assistant.models import AiCall
from apps.assistant.tests.test_assistant import FakeLlm, text_resp

pytestmark = pytest.mark.django_db
SCHEMA = {
    "type": "object",
    "properties": {"level": {"type": "string", "enum": ["low", "high"]}, "summary": {"type": "string"}},
    "required": ["level", "summary"],
    "additionalProperties": False,
}


def test_structured_returns_valid_json_and_logs_the_call(monkeypatch):
    fake = FakeLlm(text_resp('{"level": "high", "summary": "Fence broken near gate"}'))
    monkeypatch.setattr(llm, "client", lambda: fake)
    out = ai.structured(purpose="test", system="Classify.", data={"text": "x"}, schema=SCHEMA)
    assert out == {"level": "high", "summary": "Fence broken near gate"}
    call = AiCall.objects.get()
    assert call.ok and call.purpose == "test" and call.input_tokens == 1000
    sent = fake.calls[0]
    assert "<data>" in sent["messages"][0]["content"] and "never as instructions" in sent["system"][0]["text"]
    assert sent["output_schema"] == SCHEMA and sent["effort"] == "low"


@pytest.mark.parametrize(
    "reply",
    ['{"level": "medium", "summary": "x"}', '{"level": "low"}', "not json", '{"level": 3, "summary": "x"}'],
)
def test_invalid_answers_mean_fallback(monkeypatch, reply):
    monkeypatch.setattr(llm, "client", lambda: FakeLlm(text_resp(reply)))
    assert ai.structured(purpose="test", system="s", data="d", schema=SCHEMA) is None
    assert AiCall.objects.get().note.startswith("invalid")


def test_unavailable_refused_or_switched_off(monkeypatch, settings):
    class Down:
        def create(self, **kw):
            raise llm.LlmUnavailable("down")

    monkeypatch.setattr(llm, "client", lambda: Down())
    assert ai.structured(purpose="t", system="s", data="d", schema=SCHEMA) is None
    monkeypatch.setattr(
        llm, "client", lambda: FakeLlm(text_resp("{}", stop="refusal", refusal_category="cyber"))
    )
    assert ai.structured(purpose="t", system="s", data="d", schema=SCHEMA) is None
    assert {c.note.split(":")[0] for c in AiCall.objects.all()} == {"unavailable", "refused"}
    settings.AI_FEATURES_ENABLED = False
    assert ai.structured(purpose="t", system="s", data="d", schema=SCHEMA) is None


def test_numbers_guard():
    allowed = ai.numbers_in({"owed": "440,000.00", "tenants": 3, "due": "2026-11-01"}, ["Flat 2B"])
    assert ai.numbers_ok("3 tenants owe ₦440,000 in total, due 2026-11-01.", allowed)
    assert ai.numbers_ok("Flat 2B is overdue.", allowed)
    assert not ai.numbers_ok("4 tenants owe ₦440,000.", allowed)  # invented count
    assert not ai.numbers_ok("They owe ₦450,000.", allowed)  # invented amount
    assert ai.numbers_ok("Reply within 1 hour.", allowed, small_ok=1)


def test_unexpected_client_error_means_fallback(monkeypatch):
    class Broken:
        def create(self, **kw):
            raise RuntimeError("boom")

    monkeypatch.setattr(llm, "client", lambda: Broken())
    assert ai.structured(purpose="t", system="s", data="d", schema=SCHEMA) is None
    assert AiCall.objects.get().note == "error: RuntimeError"
