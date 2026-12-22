"""Daily point-in-time snapshots alongside each legacy latest-value table."""
import json
from datetime import date, timedelta

VERSION = "maor-v22.2-daily"
MAX_AGE_DAYS = 7  # explicit development policy, calendar days


def ensure_history(conn):
    conn.execute("""CREATE TABLE IF NOT EXISTS optimization_history (
        ticker TEXT NOT NULL, version TEXT NOT NULL, through_day TEXT NOT NULL,
        recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, payload TEXT NOT NULL)""")
    conn.execute("""CREATE INDEX IF NOT EXISTS history_asof ON optimization_history
                    (ticker, version, through_day, recorded_at)""")


def snapshot(conn, table, ticker, through):
    # table is an internal constant. Never backdate an observation.
    if through is None:
        return
    day = date.fromisoformat(through).isoformat()
    key = ticker.strip().upper()
    row = conn.execute(f"SELECT * FROM {table} WHERE ticker=?", (key,)).fetchone()
    conn.execute("""INSERT INTO optimization_history(ticker,version,through_day,payload)
                    VALUES (?,?,?,?)""", (key, VERSION, day, json.dumps(dict(row), allow_nan=False)))


def read_snapshot(conn, ticker, as_of):
    """Daily UTC cutoff. No inferred provenance for pre-v22 rows."""
    try:
        day = date.fromisoformat(as_of)
        row = conn.execute("""SELECT payload, through_day, recorded_at FROM optimization_history
            WHERE ticker=? AND version=? AND through_day BETWEEN ? AND ?
            AND recorded_at < ? AND recorded_at <= CURRENT_TIMESTAMP
            ORDER BY through_day DESC, recorded_at DESC, rowid DESC LIMIT 1""",
            (ticker.strip().upper(), VERSION, day - timedelta(days=MAX_AGE_DAYS),
             day.isoformat(), (day + timedelta(days=1)).isoformat())).fetchone()
        if row:
            return dict(json.loads(row[0]), through_day=row[1], recorded_at=row[2], version=VERSION)
        return None
    finally:
        conn.close()
