/**
 * Ordered, append-only migrations.
 *
 * Applied version is tracked in SQLite's `user_version` pragma, so no metadata
 * table is needed. Never edit a shipped migration — add a new one.
 *
 * Timestamps are stored as INTEGER Unix milliseconds throughout: unambiguous
 * across timezones and directly comparable, which the dormancy scheduler relies
 * on for every "is this account due?" query.
 */
export const MIGRATIONS: readonly string[] = [
  // 1 — accounts, sessions, tracked RA accounts and their data
  `
  CREATE TABLE dashboard_users (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    login                TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    password_hash        TEXT    NOT NULL,
    role                 TEXT    NOT NULL CHECK (role IN ('admin', 'user')),
    must_change_password INTEGER NOT NULL DEFAULT 0,
    totp_secret          TEXT,
    ra_username          TEXT,
    ra_api_key_enc       TEXT,
    ra_key_status        TEXT    NOT NULL DEFAULT 'missing'
                                 CHECK (ra_key_status IN ('missing', 'valid', 'invalid')),
    ra_key_checked_at    INTEGER,
    created_at           INTEGER NOT NULL,
    last_login_at        INTEGER
  );

  -- Sessions are keyed by a SHA-256 of the cookie token, never the token
  -- itself: a leaked database snapshot then yields nothing replayable.
  CREATE TABLE sessions (
    token_hash        TEXT    PRIMARY KEY,
    dashboard_user_id INTEGER NOT NULL REFERENCES dashboard_users(id) ON DELETE CASCADE,
    created_at        INTEGER NOT NULL,
    expires_at        INTEGER NOT NULL,
    last_seen_at      INTEGER NOT NULL,
    ip                TEXT,
    user_agent        TEXT
  );
  CREATE INDEX idx_sessions_user    ON sessions(dashboard_user_id);
  CREATE INDEX idx_sessions_expires ON sessions(expires_at);

  CREATE TABLE ra_accounts (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    username            TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    display_name        TEXT,
    avatar_url          TEXT,
    last_polled_at      INTEGER,
    last_achievement_at INTEGER,
    poll_tier           TEXT    NOT NULL DEFAULT 'cool',
    paused_at           INTEGER,
    seeded_at           INTEGER,
    created_at          INTEGER NOT NULL
  );
  -- Serves the scheduler's hot path: "which accounts are due right now?"
  CREATE INDEX idx_ra_accounts_due ON ra_accounts(paused_at, poll_tier, last_polled_at);

  CREATE TABLE subscriptions (
    dashboard_user_id INTEGER NOT NULL REFERENCES dashboard_users(id) ON DELETE CASCADE,
    ra_account_id     INTEGER NOT NULL REFERENCES ra_accounts(id)     ON DELETE CASCADE,
    is_primary        INTEGER NOT NULL DEFAULT 0,
    sort_order        INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL,
    PRIMARY KEY (dashboard_user_id, ra_account_id)
  );
  -- Reverse lookup for SSE fan-out: who is listening to this account?
  CREATE INDEX idx_subscriptions_account ON subscriptions(ra_account_id);

  CREATE TABLE ra_stats (
    ra_account_id   INTEGER PRIMARY KEY REFERENCES ra_accounts(id) ON DELETE CASCADE,
    points_hardcore INTEGER NOT NULL DEFAULT 0,
    points_softcore INTEGER NOT NULL DEFAULT 0,
    retro_points    INTEGER NOT NULL DEFAULT 0,
    rank            INTEGER,
    total_ranked    INTEGER,
    updated_at      INTEGER NOT NULL
  );

  -- The UNIQUE constraint is what makes polling idempotent: overlapping
  -- windows and re-runs of a backfill can never create duplicates.
  CREATE TABLE achievements (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    ra_account_id     INTEGER NOT NULL REFERENCES ra_accounts(id) ON DELETE CASCADE,
    ra_achievement_id INTEGER NOT NULL,
    title             TEXT    NOT NULL,
    description       TEXT    NOT NULL DEFAULT '',
    points            INTEGER NOT NULL DEFAULT 0,
    badge_name        TEXT,
    game_id           INTEGER NOT NULL,
    game_title        TEXT    NOT NULL,
    game_icon         TEXT,
    hardcore          INTEGER NOT NULL,
    earned_at         INTEGER NOT NULL,
    discovered_at     INTEGER NOT NULL,
    UNIQUE (ra_account_id, ra_achievement_id, hardcore)
  );
  CREATE INDEX idx_achievements_account_earned ON achievements(ra_account_id, earned_at DESC);
  CREATE INDEX idx_achievements_earned         ON achievements(earned_at DESC);

  CREATE TABLE game_progress (
    ra_account_id INTEGER NOT NULL REFERENCES ra_accounts(id) ON DELETE CASCADE,
    game_id       INTEGER NOT NULL,
    game_title    TEXT    NOT NULL,
    game_icon     TEXT,
    earned        INTEGER NOT NULL,
    total         INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (ra_account_id, game_id)
  );

  -- events.id doubles as the SSE event id, which turns Last-Event-ID replay
  -- into a plain "WHERE id > ?" query.
  CREATE TABLE events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ra_account_id INTEGER REFERENCES ra_accounts(id) ON DELETE CASCADE,
    type          TEXT    NOT NULL,
    payload_json  TEXT    NOT NULL,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_events_created ON events(created_at);

  -- Stored server-side rather than in localStorage so the "last visit" cursor
  -- follows the user across devices.
  CREATE TABLE read_markers (
    dashboard_user_id  INTEGER PRIMARY KEY REFERENCES dashboard_users(id) ON DELETE CASCADE,
    last_seen_event_id INTEGER NOT NULL DEFAULT 0,
    updated_at         INTEGER NOT NULL
  );
  `,

  // 2 — the game catalogue behind the per-game achievement view
  `
  -- A game's achievement list is identical for everybody, so it is stored once
  -- and shared, exactly like ra_accounts. Ten players on the same game produce
  -- one catalogue, not ten.
  CREATE TABLE games (
    game_id                       INTEGER PRIMARY KEY,
    title                         TEXT    NOT NULL,
    icon                          TEXT,
    console_id                    INTEGER,
    console_name                  TEXT,
    num_achievements              INTEGER NOT NULL DEFAULT 0,
    -- Denominator for the rarity percentage shown next to each achievement.
    num_distinct_players_casual   INTEGER NOT NULL DEFAULT 0,
    num_distinct_players_hardcore INTEGER NOT NULL DEFAULT 0,
    updated_at                    INTEGER NOT NULL
  );

  CREATE TABLE game_achievements (
    game_id              INTEGER NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
    ra_achievement_id    INTEGER NOT NULL,
    title                TEXT    NOT NULL,
    description          TEXT    NOT NULL DEFAULT '',
    points               INTEGER NOT NULL DEFAULT 0,
    true_ratio           INTEGER NOT NULL DEFAULT 0,
    badge_name           TEXT,
    -- RetroAchievements sends 'progression', 'win_condition', 'missable' or
    -- null. Left unconstrained on purpose: a CHECK would turn a new upstream
    -- category into a failed ingest rather than an unfiltered row.
    type                 TEXT,
    display_order        INTEGER NOT NULL DEFAULT 0,
    num_awarded          INTEGER NOT NULL DEFAULT 0,
    num_awarded_hardcore INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (game_id, ra_achievement_id)
  );

  -- "Which of this game's achievements has this account unlocked?" The existing
  -- idx_achievements_account_earned is ordered by date, so it cannot serve a
  -- lookup by game without scanning the account's whole history.
  CREATE INDEX idx_achievements_account_game ON achievements(ra_account_id, game_id);
  `,

  // 3 — per-console library standing
  `
  -- Global, near-static reference (~55 game systems). A console belongs to
  -- nobody, so it is fetched once with whichever key is at hand and shared.
  CREATE TABLE consoles (
    console_id     INTEGER PRIMARY KEY,
    name           TEXT    NOT NULL,
    icon_url       TEXT,
    is_game_system INTEGER NOT NULL DEFAULT 1,
    active         INTEGER NOT NULL DEFAULT 1,
    updated_at     INTEGER NOT NULL
  );

  -- One row per (account, game) with the award RetroAchievements granted.
  -- This cannot be derived from game_progress: "beaten" is an award computed by
  -- RetroAchievements from the progression and win-condition achievements, not
  -- a ratio of counters.
  CREATE TABLE account_completion (
    ra_account_id          INTEGER NOT NULL REFERENCES ra_accounts(id) ON DELETE CASCADE,
    game_id                INTEGER NOT NULL,
    title                  TEXT    NOT NULL,
    icon                   TEXT,
    console_id             INTEGER NOT NULL,
    console_name           TEXT    NOT NULL,
    max_possible           INTEGER NOT NULL DEFAULT 0,
    num_awarded            INTEGER NOT NULL DEFAULT 0,
    num_awarded_hardcore   INTEGER NOT NULL DEFAULT 0,
    -- 'mastered' | 'completed' | 'beaten-hardcore' | 'beaten-softcore' | NULL.
    -- A single *highest* award, not a set: a mastered game is not also counted
    -- as beaten. Left unconstrained so a new upstream award kind stores rather
    -- than fails the sync.
    highest_award_kind     TEXT,
    highest_award_date     INTEGER,
    most_recent_award_date INTEGER,
    updated_at             INTEGER NOT NULL,
    PRIMARY KEY (ra_account_id, game_id)
  );
  CREATE INDEX idx_account_completion_console ON account_completion(ra_account_id, console_id);

  ALTER TABLE ra_accounts ADD COLUMN completion_synced_at INTEGER;
  `,
];
