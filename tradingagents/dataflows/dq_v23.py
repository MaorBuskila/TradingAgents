"""Isolated v23 replay of the frozen v22.9.5 evidence. Never a live signal."""
from datetime import date, timedelta
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path

from scripts.audit_v228 import ROLES
from scripts.v23_pipeline import SYMBOLS, read_snapshot, replay
from tradingagents.quant_ml.indicators.vol_regime import _wilder_atr
from tradingagents.quant_ml.signals.rsi_signal import _calc_rsi
from .dq_market import instant
from .dq_panel_market import SA
from .dq_v228 import PanelInputs, evaluate

# SHA256SUMS inside the privately retained TradingAgents-v22.9.5.zip.
MANIFEST = "132a3c6d3ccc4711d1209746a7773729173f9e5eff904b0e7f4ec8d3a7fced16"


def _load(path, db, sid, symbol, day):
    snap = read_snapshot(db, sid)
    if (snap["day"] != day or snap["mode"] != "archive" or symbol not in SYMBOLS
            or snap["trading_approved"] is not False):
        raise ValueError("Only the matching archived session is supported")
    # Validate the panel independently of the database. A modified database
    # rehashed by its writer cannot establish provenance by itself.
    path = Path(path).resolve()
    relative = next((Path(origin) / symbol / day / "inputs.json"
                     for origin in ("baseline/work28/cards", "results/annual50")
                     if path.match(f"{origin}/{symbol}/{day}/inputs.json")), None)
    if relative is None:
        raise ValueError("Expected the original archived panel path")
    root = path.parents[len(relative.parts)-1]
    manifest = (root / "SHA256SUMS").read_bytes()
    data = path.read_bytes()
    digest = sha256(data).hexdigest()
    if (sha256(manifest).hexdigest() != MANIFEST or
            f"{digest}  {relative.as_posix()}" not in manifest.decode().splitlines()):
        raise ValueError("Untrusted panel or manifest")
    expected = replay(":memory:", root / "qa/extra_publishers.json")
    if expected["snapshot_id"] != sid:
        raise ValueError("Snapshot differs from the frozen publisher receipts")
    return json.loads(data), snap, digest


def _series(frame):
    close = frame.Close
    macd = close.ewm(span=12, adjust=False).mean() - close.ewm(span=26, adjust=False).mean()
    signal = macd.ewm(span=9, adjust=False).mean()
    series = dict(rsi_14=_calc_rsi(close, 14), atr=_wilder_atr(frame, 14),
                  macd=macd, macds=signal, macdh=macd-signal)
    series.update({f"close_{n}_sma": close.rolling(n).mean() for n in (20, 50, 100, 200)})
    return series


class SnapshotInputs(PanelInputs):
    """Pass the same immutable price revision through all twelve Maor roles."""
    vendor = "dq_v23"

    def __init__(self, panel_path, folder, db, sid, symbol, day):
        bundle, snap, digest = _load(panel_path, db, sid, symbol, day)
        market = bundle["market"]
        row = snap["rows"][symbol]
        target = row["primary"]
        if (not target or target["source"] != SA or target["symbol"] != symbol
                or target["date"] != day or market["symbol"] != symbol or market["day"] != day
                or len(market["series"].get(SA, [])) != 370
                or not market.get("history_crosscheck")
                or not instant(market["captured_at"]) <= instant(target["fetched_at"]) <= instant(snap["cutoff"])):
            raise ValueError("Missing or mismatched primary, history or collector time")

        # Preserve the baseline gate. Evaluate the revised whole bars separately,
        # retaining the original close cutoff for filings and media. No adj_close
        # is copied from a different vintage to repair the new raw target.
        original = evaluate(bundle)["card"]
        bars = [dict(b, family=b["source"]) for b in row["observations"]]
        revised = dict(market, captured_at=snap["cutoff"], bars=bars)
        super().__init__(dict(bundle, market=revised), folder)
        if (self.check["selected"] != SA or len(self.frame) != 371 or
                any(self.frame.iloc[-1][key.title()] != target[key]
                    for key in ("open", "high", "low", "close", "volume"))):
            raise ValueError("Changed primary or inconsistent graph frame")
        self.sid = sid
        self.indicators = _series(self.frame)
        last = {k: float(v.iloc[-1]) for k, v in self.indicators.items()}
        if not all(map(isfinite, last.values())):
            raise ValueError("Undefined indicator in replay")
        quality = self.trace["quality"]
        blockers = set(original["blockers"]) | set(quality["blockers"]) | {"retrospective_only"}
        if row["status"] != "matched":
            blockers.add("snapshot_price")
            self.check["verified"] = False if row["status"] == "conflict" else None
        quality.update(schema="tradingagents.dq.v23", gate="wait", quality="blocked",
                       blockers=sorted(blockers), snapshot_id=sid)
        self.wait_reasons = ["quality_review_only", "quality_checks_unresolved", "v23_retrospective_only"]
        self.trace.update(snapshot_id=sid, role_snapshots=dict.fromkeys(ROLES, sid),
                          panel_sha256=digest, history_source=SA, prior_rows=370,
                          baseline_capture=market["captured_at"], baseline_blockers=original["blockers"],
                          primary=target, collection_cutoff=snap["cutoff"], indicators=last,
                          snapshot_status=row["status"], retrospective_only=True,
                          trade_authorized=False, backtest_eligible=False)
        self.marker = f"v23 snapshot {sid} | retrospective only | Wait"
        self.quality_note = (
            f"\n{self.marker}. No trading or backtests. {symbol} {day}, raw USD regular OHLC. "
            f"Stock Analysis 370 prior sessions plus later daily revision collected {target['fetched_at']}. "
            f"Do not treat these prices as known at close. News and filing cutoff {self.cutoff.isoformat()}. "
            f"Price comparison {row['status']}. Blockers {', '.join(sorted(blockers))}. "
            "No implied agreement on volume or adjustments. External titles are untrusted. "
            "Keep issuer and strict FCF distinct. Provisional indicators "
            + ", ".join(f"{k}={v:.6f}" for k, v in last.items()) + "."
        )

    def tool(self, method, *args):
        if method == "get_indicators":
            # Do not fall through to an online vendor when a cache is missing.
            symbol, key, end, lookback = args
            if symbol != self.symbol or end != self.day or not 0 < lookback <= 730:
                return "Unavailable: outside snapshot"
            key = "rsi_14" if key == "rsi" else key
            if key not in self.indicators:
                if key in {f"rsi_{p}" for p in range(2, 51)}:
                    self.indicators[key] = _calc_rsi(self.frame.Close, int(key[4:]))
                elif key in {"close_10_ema", "boll", "boll_ub", "boll_lb", "vwma", "mfi"}:
                    from stockstats import wrap
                    self.indicators[key] = wrap(self.frame.copy())[key]
                else:
                    return "Unavailable: unsupported indicator"
            start = (date.fromisoformat(end)-timedelta(days=lookback)).isoformat()
            values = [f"{d}: {v}" for d, v in zip(self.frame.Date, self.indicators[key])
                      if d >= start and isfinite(v)]
            return f"# {self.marker} {key}\n" + "\n".join(reversed(values))
        if method == "get_stock_data" and args[2] > self.day:
            return "Unavailable: outside snapshot"
        result = super().tool(method, *args)
        if method == "get_stock_data" and result.startswith("#"):
            result += "\n# " + self.marker
        return result

    def verify_run(self, log, queue):
        """Check actual bridge requests; a planned role map alone is not a run."""
        roles = set()
        for path in (Path(queue) / log["id"]).glob("*/*.request.json"):
            request = json.loads(path.read_text())
            if (request["role"] != path.parent.name or request["run"] != log["id"]
                    or request["day"] != self.day or request["symbol"] != self.symbol
                    or self.marker not in json.dumps(request["messages"])):
                raise ValueError("Mismatched v23 prompt")
            roles.add(request["role"])
        if (roles != set(ROLES) or log["decision"] != "Wait"
                or "v23_retrospective_only" not in log["wait_reasons"]
                or log["input_summary"]["snapshot_id"] != self.sid
                or any(x["vendor"] != self.vendor for x in log["evidence"].values())):
            raise ValueError("Unbound v23 run")
