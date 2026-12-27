import httpx
import pytest

from app import model
from app.model import ChatCompleter, ModelUnavailable, RateGate, parse_duration


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0
        self.slept: list[float] = []

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(round(seconds, 3))
        self.now += seconds


def gate_with_clock():
    clock = FakeClock()
    return RateGate(min_interval=7.5, clock=clock, sleep=clock.sleep), clock


def headers(left: int, reset: str) -> dict:
    return {"x-ratelimit-remaining-tokens": str(left), "x-ratelimit-reset-tokens": reset}


@pytest.mark.parametrize(
    "text, seconds",
    [("12.21s", 12.21), ("2m59.5s", 179.5), ("1h40m48s", 6048.0), ("450ms", 0.45), ("7.66ms", 0.00766), ("", None), ("soon", None)],
)
def test_parse_duration(text, seconds):
    assert parse_duration(text) == (pytest.approx(seconds) if seconds is not None else None)


def test_first_call_does_not_wait():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    assert clock.slept == []


def test_calls_are_at_least_seven_and_a_half_seconds_apart():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    clock.now += 2
    gate.wait_turn()
    assert clock.slept == [5.5]


def test_no_wait_after_a_long_gap_with_tokens_to_spare():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    gate.record(headers(6000, "9s"), 1300)
    clock.now += 10
    gate.wait_turn()
    assert clock.slept == []


def test_low_tokens_waits_until_the_reset():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    gate.record(headers(1500, "12.5s"), 1300)
    gate.wait_turn()
    # 7.5 s spacing first, then the rest of the 12.5 s token reset.
    assert clock.slept == [7.5, 5.0]


def test_estimate_is_the_largest_recent_call():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    gate.record(headers(2400, "20s"), 2600)  # 2400 left would pass the 2000 floor, not 2600
    clock.now += 8
    gate.wait_turn()
    assert gate.estimate() == 2600
    assert clock.slept == [12.0]


def test_reset_already_passed_does_not_wait():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    gate.record(headers(100, "3s"), 1300)
    clock.now += 8
    gate.wait_turn()
    assert clock.slept == []


def test_unreadable_headers_are_ignored():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    gate.record({"x-ratelimit-remaining-tokens": "lots", "x-ratelimit-reset-tokens": "12s"}, None)
    clock.now += 8
    gate.wait_turn()
    assert clock.slept == []


GROQ_RPM_MESSAGE = (
    "Rate limit reached for model `openai/gpt-oss-120b` in organization `org_01abc123` service tier "
    "`on_demand` on requests per minute (RPM): Limit 10, Used 10, Requested 1. Please try again in 6s. "
    "Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing"
)


def rate_limited(message, retry_after="6"):
    def fake_post(*args, **kwargs):
        return httpx.Response(
            429,
            headers={"retry-after": retry_after} if retry_after else {},
            json={"error": {"message": message}},
        )
    return fake_post


def test_429_shows_only_the_limit_type_and_retry_time(monkeypatch):
    monkeypatch.setattr(model.httpx, "post", rate_limited(GROQ_RPM_MESSAGE))
    gate, _ = gate_with_clock()
    with pytest.raises(ModelUnavailable) as err:
        ChatCompleter("https://example.com/v1", "m", "k", gate=gate)("s", "u")
    text = str(err.value)
    assert text == "The model provider's rate limit was hit (requests per minute). Retry after 6 s."
    assert "org_" not in text and "http" not in text


def test_429_with_an_unknown_message_names_no_limit(monkeypatch):
    monkeypatch.setattr(model.httpx, "post", rate_limited("Slow down, org_999 https://x.example", retry_after=None))
    gate, _ = gate_with_clock()
    with pytest.raises(ModelUnavailable) as err:
        ChatCompleter("https://example.com/v1", "m", "k", gate=gate)("s", "u")
    assert str(err.value) == "The model provider's rate limit was hit."


def test_cut_off_reply_is_reported(monkeypatch):
    def fake_post(*args, **kwargs):
        return httpx.Response(200, json={"choices": [{"finish_reason": "length", "message": {"content": "{\"a\""}}], "usage": {"total_tokens": 1500}})

    monkeypatch.setattr(model.httpx, "post", fake_post)
    gate, _ = gate_with_clock()
    with pytest.raises(ModelUnavailable, match="cut off"):
        ChatCompleter("https://example.com/v1", "m", "k", gate=gate)("s", "u")
    assert gate.recent[-1] == 1500


def test_provider_circuit_opens_after_outages_and_recovers(monkeypatch):
    responses = iter([httpx.Response(503), httpx.Response(502), httpx.Response(
        200, json={"choices": [{"message": {"content": "ok"}}]},
    )])
    monkeypatch.setattr(model.httpx, "post", lambda *a, **k: next(responses))
    gate, clock = gate_with_clock()
    complete = ChatCompleter("https://example.com/v1", "m", "k", gate=gate)
    for status in (503, 502):
        with pytest.raises(ModelUnavailable, match=f"HTTP {status}"):
            complete("s", "u")
    with pytest.raises(ModelUnavailable, match="temporarily unreachable"):
        complete("s", "u")
    clock.now += model.OUTAGE_COOLDOWN_SECONDS
    assert complete("s", "u") == "ok"
    assert gate.upstream_failures == 0


@pytest.mark.parametrize("value, error", [(None, "is not set"), ("", "is not set"), ("soon", "must be a number"), ("-1", "between 0 and 120")])
def test_spacing_setting_is_required_and_checked(monkeypatch, value, error):
    if value is None:
        monkeypatch.delenv("MIN_CALL_INTERVAL_SECONDS", raising=False)
    else:
        monkeypatch.setenv("MIN_CALL_INTERVAL_SECONDS", value)
    with pytest.raises(RuntimeError, match=error):
        model.min_interval_from_env()


def test_configure_gate_reads_the_setting(monkeypatch):
    monkeypatch.setenv("MIN_CALL_INTERVAL_SECONDS", "0.2")
    monkeypatch.setattr(model.GATE, "min_interval", None)
    model.configure_gate()
    assert model.GATE.min_interval == 0.2


def test_a_gate_without_spacing_refuses_to_send():
    with pytest.raises(RuntimeError, match="no spacing"):
        RateGate().wait_turn()


def test_server_startup_fails_without_the_setting(monkeypatch):
    import importlib

    import app.main

    monkeypatch.delenv("MIN_CALL_INTERVAL_SECONDS", raising=False)
    monkeypatch.setattr(app.main, "load_dotenv", lambda *a, **k: None, raising=False)
    monkeypatch.setattr("dotenv.load_dotenv", lambda *a, **k: None)
    with pytest.raises(RuntimeError, match="MIN_CALL_INTERVAL_SECONDS is not set"):
        importlib.reload(app.main)
