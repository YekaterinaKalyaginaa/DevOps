CREATE TABLE IF NOT EXISTS jobs (
 id TEXT PRIMARY KEY, url TEXT NOT NULL, status TEXT NOT NULL,
 created INTEGER NOT NULL, lease INTEGER DEFAULT 0, attempt TEXT,
 result TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created);
