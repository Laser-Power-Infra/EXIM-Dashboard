-- Accounts made on /signup (feature: users). Logins in EXIM_USERS keep working alongside these.

CREATE TABLE IF NOT EXISTS exim_users (
  email         text PRIMARY KEY,
  name          text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
