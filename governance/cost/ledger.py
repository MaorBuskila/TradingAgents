"""Local, fail-closed accounting for a trusted data-only adapter.

Use a durable private file, one stable run ID and a stable key for each logical call.
The provider must enforce max_data and disable AI before dispatch. The ledger
detects violations but cannot undo external charges. Never store secrets as results.
"""
import hashlib
import json
import os
import sqlite3
from contextlib import contextmanager


def _amount(value):
    return type(value) is int and 0 <= value <= 2**63 - 1


def _identifier(value):
    if type(value) is not str or not value.strip():
        raise ValueError("nonempty identifier required")
    return value


def _encode(value):
    """Require JSON-native values, including exact string keys and finite numbers."""
    try:
        encoded = json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))
        if json.loads(encoded) != value:
            raise ValueError("lossy conversion")
        return encoded
    except (TypeError, ValueError, RecursionError) as error:
        raise ValueError("invalid JSON") from error


class Ledger:
    def __init__(self, path, run_id, data_limit, request_limit):
        if not _amount(data_limit) or not _amount(request_limit):
            raise ValueError("invalid limits")
        if os.fspath(path) in ("", ":memory:", b"", b":memory:"):
            raise ValueError("persistent file required")
        self.path = os.path.abspath(os.fsdecode(path))
        self.run_id = _identifier(run_id)
        with self._transaction() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS budget_runs(
                run TEXT PRIMARY KEY, data_limit INTEGER NOT NULL, request_limit INTEGER NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS budget_calls(
                run TEXT NOT NULL REFERENCES budget_runs(run), call_key TEXT NOT NULL,
                digest TEXT NOT NULL, ceiling INTEGER NOT NULL,
                state TEXT NOT NULL CHECK(state IN ('pending','complete','quarantined')),
                result TEXT, data INTEGER, ai INTEGER, PRIMARY KEY(run,call_key))""")
            db.execute("INSERT OR IGNORE INTO budget_runs VALUES(?,?,?)",
                       (self.run_id, data_limit, request_limit))
            if self._limits(db) != (data_limit, request_limit):
                raise ValueError("cannot change run limits")

    @contextmanager
    def _transaction(self):
        db = sqlite3.connect(self.path, isolation_level=None, timeout=10)
        try:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA synchronous=FULL")
            db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        finally:
            db.close()  # rolls back an uncommitted transaction

    def _limits(self, db):
        limits = db.execute("SELECT data_limit, request_limit FROM budget_runs WHERE run=?",
                            (self.run_id,)).fetchone()
        if limits is None:
            raise ValueError("missing run")
        return limits

    def _usage(self, db):
        rows = db.execute("SELECT state, ceiling, data, ai FROM budget_calls WHERE run=?",
                          (self.run_id,))
        u = dict(data_credits=0, ai_credits=0, requests=0, reserved_data=0,
                 pending=False, quarantined=False, unknown=False)
        for state, ceiling, data, ai in rows:
            u["requests"] += 1
            u["data_credits"] += data or 0
            u["ai_credits"] += ai or 0
            if state != "complete":
                u[state] = True
                if data is None:
                    u["reserved_data"] += ceiling
                if data is None or ai is None:
                    u["unknown"] = True
        return u

    def usage(self):
        with self._transaction() as db:
            self._limits(db)
            return self._usage(db)

    def execute(self, key, payload, max_data, callback):
        """Reserve before dispatch. Retry a busy key later. Never retry an unknown charge."""
        _identifier(key)
        if not _amount(max_data) or not callable(callback):
            raise ValueError("invalid reservation")
        digest = hashlib.sha256(_encode(payload).encode()).hexdigest()
        identity = (self.run_id, key)
        with self._transaction() as db:
            limits = self._limits(db)
            old = db.execute("""SELECT digest, ceiling, state, result FROM budget_calls
                                WHERE run=? AND call_key=?""", identity).fetchone()
            if old:
                if old[:2] != (digest, max_data):
                    raise ValueError("idempotency conflict")
                if old[2] != "complete":
                    raise ValueError(old[2])
                return json.loads(old[3])
            usage = self._usage(db)
            if usage["quarantined"] or usage["pending"]:
                raise ValueError("run quarantined or pending")
            if usage["requests"] >= limits[1] or usage["data_credits"] + max_data > limits[0]:
                raise ValueError("budget exhausted")
            db.execute("""INSERT INTO budget_calls(run,call_key,digest,ceiling,state)
                          VALUES(?,?,?,?,'pending')""", (*identity, digest, max_data))

        # No DB lock during dispatch. An abrupt exit leaves a blocking pending row.
        data = ai = output = None
        try:
            response = callback()
            if type(response) is not tuple or len(response) != 3:
                raise ValueError("missing receipt")
            result, raw_data, raw_ai = response
            data = raw_data if _amount(raw_data) else None
            ai = raw_ai if _amount(raw_ai) else None
            if data is None or data > max_data or ai != 0:
                raise ValueError("invalid charge")
            output = _encode(result)
        except Exception:
            # Do not expose adapter errors or retain untrusted result bodies.
            output = None
        state = "complete" if output is not None else "quarantined"
        with self._transaction() as db:
            changed = db.execute("""UPDATE budget_calls SET state=?, result=?, data=?, ai=?
                WHERE run=? AND call_key=? AND digest=? AND ceiling=? AND state='pending'""",
                (state, output, data, ai, *identity, digest, max_data)).rowcount
            if changed != 1:
                raise ValueError("missing reservation")
        if output is None:
            raise ValueError("quarantined after failed call or invalid receipt")
        return json.loads(output)
