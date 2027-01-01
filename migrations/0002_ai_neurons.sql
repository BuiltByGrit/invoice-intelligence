-- Workers AI usage reserved and spent per UTC day, the period Cloudflare's free allowance uses.
ALTER TABLE ai_usage ADD COLUMN neurons INTEGER NOT NULL DEFAULT 0;
