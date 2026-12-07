-- Hand-written. drizzle-kit rebuilt `paths`, which deletes every path step (see
-- 0004). ADD COLUMN keeps the table. The default only fills the column for the
-- paths already saved; the UPDATE then numbers each profile's paths in the
-- order they were made, as getLatestPath read them before.
ALTER TABLE `paths` ADD `version` integer DEFAULT 1 NOT NULL CONSTRAINT "paths_version_positive" CHECK("version" >= 1);--> statement-breakpoint
UPDATE `paths` SET `version` = (
	SELECT count(*) FROM `paths` AS `earlier`
	WHERE `earlier`.`profile_id` = `paths`.`profile_id` AND `earlier`.`rowid` <= `paths`.`rowid`
);--> statement-breakpoint
CREATE UNIQUE INDEX `paths_profile_version_unique` ON `paths` (`profile_id`,`version`);
