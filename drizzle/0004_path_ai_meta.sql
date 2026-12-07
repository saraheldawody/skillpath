-- Hand-written. drizzle-kit rebuilt `paths` to add the check, which deletes every
-- path step: migrations run in a transaction, where PRAGMA foreign_keys=OFF does
-- nothing, so DROP TABLE `paths` cascades to `path_steps`. ADD COLUMN keeps the
-- table. The check sits on the second column and covers both.
ALTER TABLE `paths` ADD `ai_source` text;--> statement-breakpoint
ALTER TABLE `paths` ADD `ai_note` text CONSTRAINT "paths_ai_meta_fields" CHECK(("ai_source" IS NULL AND "ai_note" IS NULL)
	OR ("ai_source" IS 'ai' AND "ai_note" IS NULL)
	OR ("ai_source" IS 'fallback' AND coalesce("ai_note", '') <> ''));
