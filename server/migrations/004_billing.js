// Billing: one subscription row per user, a record of every payment attempt, processed webhook events
// (so a repeated webhook is never applied twice) and monthly usage counters.
// No card data is ever stored: only the provider's order and payment ids, the amount and the status.
export const id = 4;
export const name = "billing: subscriptions, payments, webhook events, usage counters";

export function up(db) {
  db.exec(`
    CREATE TABLE subscriptions (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id               INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      plan                  TEXT NOT NULL CHECK (plan IN ('pro', 'business')),
      status                TEXT NOT NULL CHECK (status IN ('active', 'expired')),
      billing_cycle         TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
      currency              TEXT NOT NULL,
      amount_paid           INTEGER NOT NULL DEFAULT 0,   -- minor units paid (plus credit carried) for the current span; used for upgrade credit
      provider              TEXT NOT NULL,                -- 'razorpay', or 'manual' for plans granted from the command line
      started_at            TEXT NOT NULL,
      current_period_start  TEXT NOT NULL,
      current_period_end    TEXT NOT NULL,                -- the renewal / expiry date
      cancel_at_period_end  INTEGER NOT NULL DEFAULT 0,
      scheduled_plan        TEXT CHECK (scheduled_plan IS NULL OR scheduled_plan IN ('pro')),
      canceled_at           TEXT,
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL
    );
    CREATE INDEX idx_subscriptions_end ON subscriptions (status, current_period_end);

    CREATE TABLE payments (
      id                   INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id              INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider             TEXT NOT NULL,
      provider_order_id    TEXT NOT NULL UNIQUE,
      provider_payment_id  TEXT UNIQUE,
      plan                 TEXT NOT NULL CHECK (plan IN ('pro', 'business')),
      billing_cycle        TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'yearly')),
      kind                 TEXT NOT NULL CHECK (kind IN ('new', 'renewal', 'upgrade')),
      currency             TEXT NOT NULL,
      amount               INTEGER NOT NULL,              -- minor units (paise / cents) the customer is asked to pay
      credit_applied       INTEGER NOT NULL DEFAULT 0,    -- value of unused time taken off an upgrade
      mode                 TEXT NOT NULL CHECK (mode IN ('test', 'live')),
      status               TEXT NOT NULL CHECK (status IN ('created', 'pending', 'paid', 'failed')),
      failure_reason       TEXT,
      created_at           TEXT NOT NULL,
      updated_at           TEXT NOT NULL,
      paid_at              TEXT
    );
    CREATE INDEX idx_payments_user ON payments (user_id, id DESC);

    CREATE TABLE webhook_events (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      provider     TEXT NOT NULL,
      event_id     TEXT NOT NULL,
      type         TEXT NOT NULL,
      received_at  TEXT NOT NULL,
      UNIQUE (provider, event_id)
    );

    CREATE TABLE usage_counters (
      user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period   TEXT NOT NULL,                              -- UTC month, e.g. 2026-12
      kind     TEXT NOT NULL CHECK (kind IN ('audit', 'ai')),
      count    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, period, kind)
    );
  `);
}
