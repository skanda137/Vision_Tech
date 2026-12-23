"""Calls an OpenAI-compatible chat endpoint (NVIDIA's by default)."""

import logging
import os

import httpx

log = logging.getLogger("misconception_radar.model")

DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEFAULT_MODEL = "meta/llama-3.3-70b-instruct"
TIMEOUT_SECONDS = 45.0
MAX_TOKENS = 1500


class ModelUnavailable(Exception):
    """The model could not be reached or refused the request."""


class ChatCompleter:
    def __init__(self, base_url: str, model: str, api_key: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key

    @classmethod
    def from_env(cls) -> "ChatCompleter":
        key = os.environ.get("MODEL_API_KEY", "").strip()
        if not key:
            raise ModelUnavailable("MODEL_API_KEY is not set on the server.")
        return cls(
            base_url=os.environ.get("MODEL_BASE_URL", DEFAULT_BASE_URL),
            model=os.environ.get("MODEL_NAME", DEFAULT_MODEL),
            api_key=key,
        )

    def __call__(self, system: str, user: str) -> str:
        try:
            response = httpx.post(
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

        limits = {k: v for k, v in response.headers.items() if k.lower().startswith(("x-ratelimit", "retry-after"))}
        if response.status_code != 200:
            log.info("model call status=%s limits=%s", response.status_code, limits)
            raise ModelUnavailable(f"The model provider returned HTTP {response.status_code}.")
        try:
            body = response.json()
            choice = body["choices"][0]
            content = choice["message"]["content"] or ""
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise ModelUnavailable("The model provider sent an unexpected reply.") from exc

        usage = body.get("usage") or {}
        log.info(
            "model call status=200 finish_reason=%s prompt_tokens=%s completion_tokens=%s limits=%s",
            choice.get("finish_reason"), usage.get("prompt_tokens"), usage.get("completion_tokens"), limits,
        )
        if choice.get("finish_reason") == "length":
            raise ModelUnavailable("The model's reply was cut off before it finished.")
        return content
