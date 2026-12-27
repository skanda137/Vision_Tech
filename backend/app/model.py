"""Calls an OpenAI-compatible chat endpoint (NVIDIA's by default), paced by one rate gate."""

import logging
import os
import re
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping

import httpx

log = logging.getLogger("misconception_radar.model")

DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEFAULT_MODEL = "meta/llama-3.3-70b-instruct"
TIMEOUT_SECONDS = 45.0
MAX_TOKENS = 1500
OUTAGE_THRESHOLD = 2
OUTAGE_COOLDOWN_SECONDS = 25


class ModelUnavailable(Exception):
    """The model could not be reached or refused the request."""


_DURATION_PART = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")
_UNIT_SECONDS = {"h": 3600.0, "m": 60.0, "s": 1.0, "ms": 0.001}


def parse_duration(text: str | None) -> float | None:
    """Groq writes resets like '12.21s', '2m59.5s', '1h40m48s' or '450ms'."""
    if not text:
        return None
    parts = _DURATION_PART.findall(text)
    if not parts or "".join(n + u for n, u in parts) != text.strip():
        return None
    return sum(float(n) * _UNIT_SECONDS[u] for n, u in parts)


class RateGate:
    """One call at a time, at least `min_interval` apart, and a wait when the
    provider says too few tokens are left this minute. No retries."""

    def __init__(
        self,
        min_interval: float | None = None,
        token_floor: int = 2000,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.lock = threading.Lock()
        self.min_interval = min_interval
        self.token_floor = token_floor
        self.clock = clock
        self.sleep = sleep
        self.last_sent: float | None = None
        self.tokens_left: int | None = None
        self.tokens_reset_at: float | None = None
        self.recent = deque(maxlen=5)
        self.upstream_failures = 0
        self.cooldown_until = 0.0

    def check_provider(self) -> None:
        if self.clock() < self.cooldown_until:
            raise ModelUnavailable("The model provider is temporarily unreachable. Try again shortly.")

    def record_availability(self, failed: bool) -> None:
        self.upstream_failures = self.upstream_failures + 1 if failed else 0
        if self.upstream_failures >= OUTAGE_THRESHOLD:
            self.cooldown_until = self.clock() + OUTAGE_COOLDOWN_SECONDS

    def estimate(self) -> int:
        return max(self.token_floor, max(self.recent, default=0))

    def wait_turn(self) -> None:
        """Call with `lock` held, just before sending."""
        if self.min_interval is None:
            raise RuntimeError("The rate gate has no spacing: call configure_gate() first.")
        if self.last_sent is not None:
            gap = self.last_sent + self.min_interval - self.clock()
            if gap > 0:
                self.sleep(gap)
        if self.tokens_left is not None and self.tokens_reset_at is not None:
            if self.tokens_left < self.estimate():
                until_reset = self.tokens_reset_at - self.clock()
                if until_reset > 0:
                    log.info("rate gate: %s tokens left, need ~%s, waiting %.1f s", self.tokens_left, self.estimate(), until_reset)
                    self.sleep(until_reset)
        self.last_sent = self.clock()

    def record(self, headers: Mapping[str, str], total_tokens: int | None) -> None:
        """Call with `lock` held, after the reply."""
        if total_tokens:
            self.recent.append(total_tokens)
        left, reset = headers.get("x-ratelimit-remaining-tokens"), parse_duration(headers.get("x-ratelimit-reset-tokens"))
        if left is not None and left.isdigit() and reset is not None:
            self.tokens_left = int(left)
            self.tokens_reset_at = self.clock() + reset


GATE = RateGate()  # spacing comes from MIN_CALL_INTERVAL_SECONDS, see configure_gate()

INTERVAL_SETTING = "MIN_CALL_INTERVAL_SECONDS"


def min_interval_from_env() -> float:
    """Seconds between model calls. Required: 7.5 suits Groq's free plan (10 requests a minute);
    a paid plan allows far less. There is no default, so a deploy cannot silently use the wrong one."""
    raw = os.environ.get(INTERVAL_SETTING, "").strip()
    if not raw:
        raise RuntimeError(f"{INTERVAL_SETTING} is not set. Use 7.5 on Groq's free plan.")
    try:
        value = float(raw)
    except ValueError:
        raise RuntimeError(f"{INTERVAL_SETTING} must be a number of seconds, not {raw!r}.") from None
    if not 0 <= value <= 120:
        raise RuntimeError(f"{INTERVAL_SETTING} must be between 0 and 120 seconds, not {value}.")
    return value


def configure_gate() -> None:
    GATE.min_interval = min_interval_from_env()
    log.info("rate gate: at least %.2f s between model calls", GATE.min_interval)


class ChatCompleter:
    def __init__(self, base_url: str, model: str, api_key: str, gate: RateGate = GATE) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.gate = gate

    @classmethod
    def from_env(cls) -> "ChatCompleter":
        if GATE.min_interval is None:
            configure_gate()  # the server does this at startup; the eval script arrives here
        key = os.environ.get("MODEL_API_KEY", "").strip()
        if not key:
            raise ModelUnavailable("MODEL_API_KEY is not set on the server.")
        return cls(
            base_url=os.environ.get("MODEL_BASE_URL", DEFAULT_BASE_URL),
            model=os.environ.get("MODEL_NAME", DEFAULT_MODEL),
            api_key=key,
        )

    def __call__(self, system: str, user: str) -> str:
        with self.gate.lock:
            self.gate.check_provider()
            self.gate.wait_turn()
            try:
                response = self._send(system, user)
            except ModelUnavailable:
                self.gate.record_availability(failed=True)
                raise
            self.gate.record_availability(failed=response.status_code >= 500)
            body = _json_or_none(response)
            usage = (body.get("usage") or {}) if isinstance(body, dict) else {}
            self.gate.record(response.headers, usage.get("total_tokens"))

        limits = {k: v for k, v in response.headers.items() if k.lower().startswith(("x-ratelimit", "retry-after"))}
        if response.status_code == 429:
            log.info("model call status=429 limits=%s", limits)
            raise ModelUnavailable(_rate_limit_message(_error_message(body), response.headers.get("retry-after")))
        if response.status_code != 200:
            log.info("model call status=%s limits=%s", response.status_code, limits)
            raise ModelUnavailable(f"The model provider returned HTTP {response.status_code}.")
        try:
            choice = body["choices"][0]
            content = choice["message"]["content"] or ""
        except (KeyError, IndexError, TypeError) as exc:
            raise ModelUnavailable("The model provider sent an unexpected reply.") from exc

        log.info(
            "model call status=200 finish_reason=%s prompt_tokens=%s completion_tokens=%s limits=%s",
            choice.get("finish_reason"), usage.get("prompt_tokens"), usage.get("completion_tokens"), limits,
        )
        if choice.get("finish_reason") == "length":
            raise ModelUnavailable("The model's reply was cut off before it finished.")
        return content

    def _send(self, system: str, user: str) -> httpx.Response:
        try:
            return httpx.post(
                f"{self.base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                json={
                    "model": self.model,
                    "messages": [
                        {"role": "system", "content": system},
                        {"role": "user", "content": user},
                    ],
                    "temperature": 0,
                    "max_tokens": MAX_TOKENS,
                },
                timeout=TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise ModelUnavailable("The model took too long to answer.") from exc
        except httpx.HTTPError as exc:
            raise ModelUnavailable("The model provider could not be reached.") from exc


def _json_or_none(response: httpx.Response):
    try:
        return response.json()
    except ValueError:
        return None


def _error_message(body) -> str | None:
    if isinstance(body, dict) and isinstance(body.get("error"), dict):
        message = body["error"].get("message")
        return message if isinstance(message, str) else None
    return None


_LIMIT_KINDS = ("requests per minute", "requests per day", "tokens per minute", "tokens per day")


def _rate_limit_message(provider_message: str | None, retry_after: str | None) -> str:
    """Only the limit type and the retry time: the provider's own text can carry
    account identifiers and links, which must not reach the page or a log file."""
    text = (provider_message or "").lower()
    kind = next((k for k in _LIMIT_KINDS if k in text), None)
    message = "The model provider's rate limit was hit" + (f" ({kind})." if kind else ".")
    if retry_after and re.fullmatch(r"\d+(\.\d+)?", retry_after.strip()):
        message += f" Retry after {retry_after.strip()} s."
    return message
