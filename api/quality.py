"""Optional local data-quality snapshots. No network, DB or collector access."""
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import re

from fastapi import APIRouter, HTTPException, Response

router = APIRouter()


def _stamp(value):
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if not stamp.tzinfo:
        raise ValueError("Missing zone")
    return stamp


def snapshot(root, symbol, day, now):
    if not root or not re.fullmatch("[A-Z]{1,6}", symbol):
        return None
    folder = Path(root) / symbol
    if not folder.is_dir() or folder.is_symlink():
        return None
    if day is None:
        day = max((p.name for p in folder.iterdir() if re.fullmatch(r"\d{4}-\d\d-\d\d", p.name)
                   and not p.is_symlink() and (p / "card.json").is_file()), default=None)
    if not day or not re.fullmatch(r"\d{4}-\d\d-\d\d", day):
        return None
    file = folder / day / "card.json"
    if not file.is_file() or file.is_symlink() or file.parent.is_symlink():
        return None
    if file.stat().st_size > 100_000:
        raise ValueError("Oversize snapshot")
    doc = json.loads(file.read_text(encoding="utf-8"))
    if (doc["schema"] not in ("tradingagents.dq.v22.7", "tradingagents.dq.v22.8") or doc["symbol"] != symbol or doc["day"] != day
            or doc["gate"] not in ("research_only", "wait") or date.fromisoformat(day).isoformat() != day):
        raise ValueError("Wrong snapshot")
    seen, cutoff = _stamp(doc["captured_at"]), _stamp(doc["as_of"])
    if seen > now or seen < cutoff:
        raise ValueError("Invalid snapshot times")
    # A card is evidence at capture time. Expire at the next scheduled close
    # or the freshness limit, whichever comes first, even across holidays.
    stale = now >= _stamp(doc["expires_at"])
    quality = "blocked" if stale else doc.get("quality")
    parts = [{k: x[k] for k in ("id", "status", "detail", "issues")} for x in doc["sections"]]
    attempts = [{k: x[k] for k in ("source", "status", "reason") if k in x} for x in doc["attempts"]]
    return dict(symbol=symbol, day=day, quality=quality, captured_at=doc["captured_at"], as_of=doc["as_of"],
                stale=stale, gate="wait" if stale else doc["gate"], sections=parts, attempts=attempts,
                reasons=doc["reasons"] + (["expired_snapshot"] if stale else []))


@router.get("/data-quality/{ticker}")
def data_quality(ticker: str, response: Response, day: str | None = None):
    response.headers["Cache-Control"] = "no-store"
    try:
        return snapshot(os.getenv("TRADINGAGENTS_DQ_DIR"), ticker.upper(), day, datetime.now(timezone.utc))
    except (ValueError, OSError, TypeError, KeyError, AttributeError):
        raise HTTPException(status_code=503, detail="Invalid quality snapshot") from None
