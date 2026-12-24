"""Run from the research repository root with python -m scripts.v23_pilot.

Use a fresh private --db per mode. Never commit --out, the DB or provider data.
The live collector takes its time only from the UTC clock. It does not schedule
itself or exist inside the hosted Site. An operator must have provider-specific
rights to collect and retain market data for this private study.
"""
import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import sqlite3
import tempfile

from scripts.v23_pipeline import (
    DAYS, PHASES, PROVIDERS, SYMBOLS, UTC, instant, progress, replay, save_snapshot, window,
)
from scripts.v23_providers import fetch_day


def _utcnow():
    return datetime.now(UTC)


def _blocker(provider):
    keys = (("APCA_API_KEY_ID", "APCA_API_SECRET_KEY") if provider == "alpaca"
            else ("MASSIVE_API_KEY",))
    if not all(os.environ.get(k, "").strip() for k in keys):
        return "missing_credentials"
    if os.environ.get(f"V23_{provider.upper()}_AUTHORIZED") != "1":
        return "authorization_required"
    return ""


def collect(db, day, phase):
    start, end = window(day, phase)
    wanted = PROVIDERS[:1] if phase == "early" else PROVIDERS
    now = instant(_utcnow())
    blockers = {p: _blocker(p) for p in wanted}
    diagnostics = dict(mode="live", day=day, phase=phase, start=start.isoformat(),
                       end_exclusive=end.isoformat(), as_of=now.isoformat(), blockers=blockers,
                       trading_approved=False, requests=0)
    if not start <= now < end:
        return {**diagnostics, "status": "blocked", "reason": "outside_window"}
    if all(blockers.values()):
        return {**diagnostics, "status": "blocked", "reason": "no_enabled_providers"}
    progress(db)  # Refuse an archive ledger before spending provider requests.
    responses = {}
    for provider in wanted:
        if blockers[provider]:
            responses[provider] = dict(provider=provider, day=day, bars=[], requests=0,
                                       status="blocked", reason=blockers[provider])
        else:
            if not now <= _utcnow() < end:
                raise ValueError("Sampling window ended before acquisition")
            responses[provider] = fetch_day(provider, list(SYMBOLS), day, _utcnow())
    cutoff = instant(_utcnow())
    if not now <= cutoff < end:
        raise ValueError("Window changed during acquisition, no snapshot saved")
    packet = save_snapshot(db, day, phase, cutoff, responses)
    return {**packet, "progress": progress(db)}


def _write(dest, obj):
    """Publish atomically with owner-only permissions."""
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False, mode="w", encoding="utf-8") as f:
        tmp = Path(f.name)
        try:
            json.dump(obj, f, sort_keys=True, indent=2, allow_nan=False)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, dest)
    finally:
        tmp.unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest="mode", required=True)
    for name in ("live", "status", "replay"):
        cmd = cmds.add_parser(name)
        cmd.add_argument("--db", type=Path, required=True)
        cmd.add_argument("--out", type=Path, required=True)
        if name == "replay":
            cmd.add_argument("--archive", type=Path, required=True)
        if name == "live":
            cmd.add_argument("--day", choices=DAYS, required=True)
            cmd.add_argument("--phase", choices=PHASES, required=True)
    args = parser.parse_args(argv)
    files = [args.db.resolve(), args.out.resolve()]
    if args.mode == "replay":
        files.append(args.archive.resolve())
    if len(set(files)) != len(files) or args.out.is_symlink():
        parser.error("Specify distinct paths")
    previous = os.umask(0o077)
    try:
        for path in (args.db.parent, args.out.parent):
            path.mkdir(parents=True, exist_ok=True)
        if args.mode == "replay":
            result = replay(args.db, args.archive)
        elif args.mode == "status":
            result = progress(args.db)
        else:
            result = collect(args.db, args.day, args.phase)
        _write(args.out, result)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.error(f"Pilot failed ({type(error).__name__}). Verify inputs, paths, window and ledger mode.")
    finally:
        os.umask(previous)
    print(json.dumps({k: v for k, v in result.items() if k != "rows"}, sort_keys=True))
    if args.mode == "live" and not result.get("counts", {}).get("observations"):
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
