"""Per-invocation data policy and evidence shared by the analyst workers."""
import json
from concurrent.futures import Future
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from queue import SimpleQueue
from threading import Lock
from uuid import uuid4
from zoneinfo import ZoneInfo

analyst_receipts = ContextVar("analyst_receipts", default=None)
current_run = ContextVar("research_run", default=None)
NY = ZoneInfo("America/New_York")


def today():
    return datetime.now(NY).date().isoformat()


def iso(value):
    return datetime.strptime(str(value), "%Y-%m-%d").date().isoformat()


@contextmanager
def research_run(day, config):
    run = ResearchRun(day, config)
    token = current_run.set(run)
    try:
        yield run
    finally:
        current_run.reset(token)


# Position and keyword used by the registered tools. Only providers with
# bounded historical queries may participate in a replay.
BOUNDS = {
    "get_news": (2, "end_date"),
    "get_stock_data": (2, "end_date"),
    "get_global_news": (0, "curr_date"),
    "get_indicators": (2, "curr_date"),
}
SNAPSHOTS = {
    "get_fundamentals": (1, "curr_date"),
    "get_balance_sheet": (2, "curr_date"),
    "get_cashflow": (2, "curr_date"),
    "get_income_statement": (2, "curr_date"),
}


class ResearchRun:
    def __init__(self, day, config):
        self.day = iso(day)
        now = today()
        if self.day > now:
            raise ValueError("Future analysis date")
        self.replay = self.day < now
        self.config = config.copy()
        self.id = uuid4().hex
        self.started = datetime.now(timezone.utc).isoformat()
        self.messages = SimpleQueue()
        self.on_chunk = None
        self.callbacks = None
        self.evidence = {}
        self.symbol = None
        self.inputs = None
        self.price_check = {}
        self.audit = []
        self.wait_reasons = []
        self._requests = {}
        self._lock = Lock()

    def _bound(self, method, args, kwargs):
        dated = self.inputs is not None and method in SNAPSHOTS
        if not dated and method not in BOUNDS and (self.replay or self.day != today()):
            return "No verified historical publication date"
        spec = BOUNDS.get(method) or SNAPSHOTS.get(method)
        if not spec:
            return
        pos, field = spec
        value = args[pos] if pos < len(args) else kwargs.get(field)
        end = iso(value or self.day)
        if end > self.day:
            return "Requested date exceeds analysis cutoff"
        if method in SNAPSHOTS and end != self.day:
            return "Snapshot cannot be backdated"
        if pos < len(args):
            args[pos] = end
        else:
            kwargs[field] = end
        if field == "end_date":
            start = iso(args[1] if len(args) > 1 else kwargs.get("start_date"))
            if start > end:
                return "Invalid date range"

    def fetch(self, vendor, method, fn, *args, **kwargs):
        args = list(args)
        try:
            gap = self._bound(method, args, kwargs)
        except ValueError:
            gap = "Invalid date"
        key = json.dumps([vendor, method, args, kwargs], sort_keys=True, default=str)
        with self._lock:
            pending = self._requests.get(key)
            if pending is None:
                future = Future()
                ref = f"E{len(self.evidence) + 1}"
                self._requests[key] = (future, ref)
                record = self.evidence[ref] = dict(vendor=vendor, tool=method,
                    args=args, kwargs=kwargs, cutoff=self.day,
                    requested_at=datetime.now(timezone.utc).isoformat())
            receipts = analyst_receipts.get()
            if receipts is not None:
                receipts.add(pending[1] if pending else ref)
        if pending is not None:
            return pending[0].result()

        # Never hold the lock during network calls or while waiting on peers.
        try:
            result = f"Unavailable: {gap} ({self.day})" if gap else fn(*args, **kwargs)
            payload = result
            if isinstance(result, str) and result.lstrip().startswith("{"):
                try:
                    payload = json.loads(result)
                except ValueError:
                    pass
            failed = not payload or str(result).strip().lower().startswith(
                ("error", "failed", "unavailable", "no data", "no news", "no global news")
            ) or (isinstance(payload, dict) and any(
                k in payload for k in ("Error Message", "Note", "Information", "error")
            ))
            record["status"] = "blocked" if gap else "error" if failed else "ok"
            if not failed or gap:
                record["result"] = result
            value = f"[{ref}] {result}" if isinstance(result, str) else result
            future.set_result(value)
            return value
        except BaseException as exc:
            record.update(status="error", error=type(exc).__name__)
            future.set_exception(exc)
            raise
        finally:
            if record.get("status") != "ok":
                with self._lock:
                    self._requests.pop(key, None)
