"""Local readiness check for the two v23 market data providers.

Run via python3 -m scripts.v23_keycheck. The default examines names only.
An explicit --verify probes NVDA daily bars for a completed, supported date.
--prompt asks for hidden input in a real terminal. No report file or pilot job.
"""
import argparse
from contextlib import contextmanager
from datetime import date, datetime
import getpass
import json
import os
import re
import sys
import warnings

from scripts.v23_providers import HOLIDAYS, NY, UTC, fetch_day

KEYS = {
    "alpaca": ("APCA_API_KEY_ID", "APCA_API_SECRET_KEY"),
    "massive": ("MASSIVE_API_KEY",),
}
ISSUES = frozenset({
    "missing_symbols", "missing_credentials", "access_denied", "rate_limited",
    "invalid_response", "duplicate_bar", "invalid_pagination", "too_early",
    "http_error", "transport_unavailable", "market_closed", "calendar_unavailable",
})


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # Never repeat command-line values, even on accidental misuse.
        self.exit(2, "Invalid arguments. See --help. Do not pass key values as arguments.\n")


def _now():
    return datetime.now(UTC)


def _valid(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[!-~]{1,512}", value))


def _interactive():
    return sys.stdin.isatty() and sys.stderr.isatty()


def _prompt(names):
    if not _interactive():
        raise RuntimeError("hidden_input_required")
    with warnings.catch_warnings():
        # getpass emits this warning before its potentially echoing fallback.
        warnings.simplefilter("error", getpass.GetPassWarning)
        return {name: getpass.getpass(name + " (hidden) ") for name in names}


@contextmanager
def _temporary(values):
    # The existing read-only adapter resolves credentials from the environment.
    # This script runs synchronously in a dedicated, short-lived local process.
    old = {name: os.environ.get(name) for name in values}
    try:
        os.environ.update(values)
        yield
    finally:
        for name, value in old.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


def _check(source, args, now):
    names = KEYS[source]
    row = {"required": names, "requests": 0}
    if args.prompt:
        try:
            entered = _prompt(names)
        except (Exception, KeyboardInterrupt):
            return dict(row, status="blocked", reason="hidden_input_unavailable_or_cancelled")
        missing = [name for name in names if not _valid(entered[name])]
    else:
        entered = {}
        missing = [name for name in names if not _valid(os.environ.get(name))]
    if missing:
        return dict(row, status="blocked", reason="missing_or_invalid", missing=missing)
    if not args.verify:
        return dict(row, status="configured")
    try:
        with _temporary(entered):
            result = fetch_day(source, ["NVDA"], args.day, now)
        calls = result["requests"]
        if type(calls) is not int or not 0 <= calls <= 4:
            raise ValueError
        row["requests"] = calls
        if (calls and result["provider"] == source and result["day"] == args.day and
                result["status"] == "ok" and len(result["bars"]) == 1):
            bar = result["bars"][0]
            if (bar["symbol"] == "NVDA" and bar["date"] == args.day and
                    bar["source"] == source and bar["basis"] == "raw" and
                    bar["session"] == "regular" and bar["currency"] == "USD"):
                return dict(row, status="verified", observations=1)
        issue = result.get("reason")
        return dict(row, status="blocked", reason=issue if issue in ISSUES else "unverified")
    except (Exception, KeyboardInterrupt):
        return dict(row, status="blocked", reason="verification_incomplete")


def main(argv=None):
    parser = Parser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--provider", choices=tuple(KEYS), help="Check just this provider")
    parser.add_argument("--verify", action="store_true",
                        help="Authorize a one-off read-only historical data request per provider")
    parser.add_argument("--prompt", action="store_true", help="Use hidden terminal input for this check only")
    parser.add_argument("--day", help="Past US trading date YYYY-MM-DD, required with --verify")
    args = parser.parse_args(argv)
    if args.verify != bool(args.day) or (args.prompt and not args.verify):
        parser.error("Invalid mode")
    now = _now()
    if args.verify:
        try:
            target = date.fromisoformat(args.day)
        except ValueError:
            parser.error("Invalid session")
        if (target.isoformat() != args.day or target.year not in (2026, 2027)
                or target.weekday() >= 5 or args.day in HOLIDAYS
                or target >= now.astimezone(NY).date()):
            parser.error("Unsupported or incomplete session")
    sources = (args.provider,) if args.provider else tuple(KEYS)
    rows = {}
    for source in sources:
        rows[source] = _check(source, args, now)
        if rows[source].get("reason") in ("hidden_input_unavailable_or_cancelled", "verification_incomplete"):
            break
    print(json.dumps({"mode": "verify" if args.verify else "offline", "providers": rows,
                      "live_slots": 0, "trading_approved": False}, sort_keys=True))
    return 0 if all(r["status"] in ("configured", "verified") for r in rows.values()) else 2


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (Exception, KeyboardInterrupt):
        raise SystemExit("Check aborted without printing provider details.") from None
