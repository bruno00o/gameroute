CREATE TABLE IF NOT EXISTS felt_lags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    felt_at TEXT NOT NULL,
    precise INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_felt_lags_session ON felt_lags (session_id, felt_at);
