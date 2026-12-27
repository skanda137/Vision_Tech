"""Check scripted follow-up cases against a running server."""

import argparse
import json
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    cases = Path(__file__).with_name("follow-up-cases.jsonl")
    passed = 0
    total = 0
    for line in cases.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        total += 1
        payload = json.loads(line)
        name = payload.pop("name")
        expected = payload.pop("expected")
        request = Request(
            args.base_url.rstrip("/") + "/api/follow-up-check",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urlopen(request, timeout=90) as response:
                actual = json.load(response)["verdict"]
        except HTTPError as exc:
            actual = f"HTTP {exc.code}"
        except (URLError, TimeoutError):
            actual = "request failed"
        match = actual == expected
        passed += match
        print(f"{'PASS' if match else 'MISS'} {name}: expected {expected}, got {actual}", flush=True)
    print(f"{passed}/{total} scripted cases matched. Development check with team-authored examples.")
    return int(passed != total)


if __name__ == "__main__":
    raise SystemExit(main())
