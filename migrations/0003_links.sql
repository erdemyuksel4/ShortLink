-- Public URL shortener. Ids share one namespace with `shares` (checked in code before insert).
CREATE TABLE links (
  id          TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  created_by  TEXT NOT NULL CHECK (created_by IN ('public', 'admin')),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  -- Set by the admin to take a link down (abuse). The target URL itself never changes.
  disabled_at INTEGER
);
CREATE INDEX links_created_at ON links(created_at);

CREATE TRIGGER links_target_immutable BEFORE UPDATE OF id, url, created_by, created_at ON links
BEGIN
  SELECT RAISE(ABORT, 'link targets are immutable');
END;

-- Domains (and all their subdomains) that may not be shortened or redirected to.
CREATE TABLE blocked_domains (
  domain     TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
