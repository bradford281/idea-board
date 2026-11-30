-- Residents who have verified an email address.
CREATE TABLE IF NOT EXISTS voters (
  id          INTEGER PRIMARY KEY,
  email       TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One-time sign-in links. Only a hash of the token is stored.
CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash  TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0
);

-- Browser sessions. Only a hash of the cookie value is stored.
CREATE TABLE IF NOT EXISTS sessions (
  id_hash     TEXT PRIMARY KEY,
  voter_id    INTEGER NOT NULL REFERENCES voters(id),
  expires_at  INTEGER NOT NULL
);

-- moderation: pending | approved | hidden   (controls visibility)
-- status:     open | under_review | brought_to_council | done | declined   (public progress label)
CREATE TABLE IF NOT EXISTS ideas (
  id              INTEGER PRIMARY KEY,
  title           TEXT NOT NULL,
  body            TEXT NOT NULL DEFAULT '',
  category        TEXT NOT NULL DEFAULT 'Other',
  author_id       INTEGER REFERENCES voters(id),
  moderation      TEXT NOT NULL DEFAULT 'pending',
  status          TEXT NOT NULL DEFAULT 'open',
  merged_into_id  INTEGER REFERENCES ideas(id),
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One vote per voter per idea, enforced by the primary key.
CREATE TABLE IF NOT EXISTS votes (
  idea_id     INTEGER NOT NULL REFERENCES ideas(id),
  voter_id    INTEGER NOT NULL REFERENCES voters(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (idea_id, voter_id)
);

CREATE INDEX IF NOT EXISTS idx_ideas_visible ON ideas(moderation, merged_into_id);
CREATE INDEX IF NOT EXISTS idx_votes_voter ON votes(voter_id);
