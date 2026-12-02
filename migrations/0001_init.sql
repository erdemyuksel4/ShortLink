-- Registered client sites. base_url is where Mode B redirects (with #s=<id> appended).
CREATE TABLE apps (
  app_id     TEXT PRIMARY KEY,
  base_url   TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Origins allowed to create (and read via CORS) entries for an app.
-- Stored exactly as browsers send them: scheme://host[:port], no trailing slash.
CREATE TABLE app_origins (
  app_id TEXT NOT NULL REFERENCES apps(app_id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  PRIMARY KEY (app_id, origin)
);
CREATE INDEX app_origins_origin ON app_origins(origin);

CREATE TABLE shares (
  id         TEXT PRIMARY KEY,
  app_id     TEXT NOT NULL REFERENCES apps(app_id),
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Shared links must never change once created.
CREATE TRIGGER shares_immutable BEFORE UPDATE ON shares
BEGIN
  SELECT RAISE(ABORT, 'shares are immutable');
END;
