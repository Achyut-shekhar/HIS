-- Each session records the user's token version when it began. "Log out
-- everywhere" and staff exit bump the user's version, which ends every older
-- session at its next request or refresh. The session table is empty at this
-- point in every environment (no logins existed before this migration).
ALTER TABLE "session" ADD COLUMN "token_version" INTEGER NOT NULL;
ALTER TABLE "session" ADD CONSTRAINT session_token_version_nonneg CHECK (token_version >= 0);
