-- Apply only to a private development V23_DB binding. No application tables.
CREATE TABLE IF NOT EXISTS ta_v239_jobs (
    day TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('early','late','next')),
    token TEXT NOT NULL UNIQUE, attempt INTEGER NOT NULL CHECK(attempt BETWEEN 1 AND 3),
    started INTEGER NOT NULL, expires INTEGER NOT NULL CHECK(expires > started),
    state TEXT NOT NULL CHECK(state IN ('running','retry','done','failed')),
    retry_at INTEGER, snapshot_id TEXT,
    PRIMARY KEY(day,phase),
    CHECK ((state = 'retry') = (retry_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ta_v239_snapshots (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) = 64),
    day TEXT NOT NULL, phase TEXT NOT NULL, cutoff INTEGER NOT NULL,
    attempt INTEGER NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
    UNIQUE(day,phase,attempt), UNIQUE(day,cutoff)
);
--> statement-breakpoint
-- The source bar is embedded in the immutable snapshot. Index each bar once.
CREATE TABLE IF NOT EXISTS ta_v239_observations (
    id TEXT NOT NULL PRIMARY KEY CHECK(length(id) = 64),
    snapshot_id TEXT NOT NULL REFERENCES ta_v239_snapshots(id),
    day TEXT NOT NULL, symbol TEXT NOT NULL, source TEXT NOT NULL,
    fetched TEXT NOT NULL, previous_id TEXT REFERENCES ta_v239_observations(id),
    UNIQUE(day,symbol,source,fetched)
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS ta_v239_block_snapshot_update BEFORE UPDATE ON ta_v239_snapshots
BEGIN SELECT RAISE(ABORT, 'immutable snapshot'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS ta_v239_block_snapshot_delete BEFORE DELETE ON ta_v239_snapshots
BEGIN SELECT RAISE(ABORT, 'immutable snapshot'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS ta_v239_block_observation_update BEFORE UPDATE ON ta_v239_observations
BEGIN SELECT RAISE(ABORT, 'immutable observation'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS ta_v239_block_observation_delete BEFORE DELETE ON ta_v239_observations
BEGIN SELECT RAISE(ABORT, 'immutable observation'); END;
