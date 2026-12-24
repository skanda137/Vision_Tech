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
    return RateGate(min_interval=6.0, token_floor=2000, clock=clock, sleep=clock.sleep), clock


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


def test_calls_are_at_least_six_seconds_apart():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    clock.now += 2
    gate.wait_turn()
    assert clock.slept == [4.0]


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
    # 6 s spacing first, then the rest of the 12.5 s token reset.
    assert clock.slept == [6.0, 6.5]


def test_estimate_is_the_largest_recent_call():
    gate, clock = gate_with_clock()
    gate.wait_turn()
    gate.record(headers(2400, "20s"), 2600)  # 2400 left would pass the 2000 floor, not 2600
    clock.now += 7
    gate.wait_turn()
    assert gate.estimate() == 2600
    assert clock.slept == [13.0]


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
    clock.now += 7
    gate.wait_turn()
    assert clock.slept == []


def test_429_shows_groq_message_and_retry_after(monkeypatch):
    def fake_post(*args, **kwargs):
        return httpx.Response(
            429,
            headers={"retry-after": "7", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "7s"},
            json={"error": {"message": "Rate limit reached for tokens per minute."}},
        )

    monkeypatch.setattr(model.httpx, "post", fake_post)
    gate, _ = gate_with_clock()
    completer = ChatCompleter("https://example.com/v1", "m", "k", gate=gate)
    with pytest.raises(ModelUnavailable) as err:
        completer("s", "u")
    assert str(err.value) == (
        "The model provider's rate limit was hit: Rate limit reached for tokens per minute. Retry after 7 s."
    )


def test_cut_off_reply_is_reported(monkeypatch):
    def fake_post(*args, **kwargs):
        return httpx.Response(200, json={"choices": [{"finish_reason": "length", "message": {"content": "{\"a\""}}], "usage": {"total_tokens": 1500}})

    monkeypatch.setattr(model.httpx, "post", fake_post)
    gate, _ = gate_with_clock()
    with pytest.raises(ModelUnavailable, match="cut off"):
        ChatCompleter("https://example.com/v1", "m", "k", gate=gate)("s", "u")
    assert gate.recent[-1] == 1500
