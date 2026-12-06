-- Hand-written: drizzle-kit's version copied old rows with columns they do not have.
-- No code wrote paths before this migration, so both tables are recreated empty;
-- old rows would have no weekly_hours and no reason anyway.
DROP TABLE `path_steps`;--> statement-breakpoint
DROP TABLE `paths`;--> statement-breakpoint
CREATE TABLE `paths` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`goal` text NOT NULL,
	`weekly_hours` integer NOT NULL,
	`total_hours` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "paths_weekly_hours_range" CHECK("paths"."weekly_hours" BETWEEN 1 AND 168),
	CONSTRAINT "paths_total_hours_not_negative" CHECK("paths"."total_hours" >= 0),
	CONSTRAINT "paths_goal_is_json" CHECK(json_valid("paths"."goal"))
);--> statement-breakpoint
CREATE TABLE `path_steps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path_id` text NOT NULL,
	`position` integer NOT NULL,
	`skill_id` integer NOT NULL,
	`from_level` integer NOT NULL,
	`to_level` integer NOT NULL,
	`hours` integer NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	FOREIGN KEY (`path_id`) REFERENCES `paths`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "path_steps_position_positive" CHECK("path_steps"."position" >= 1),
	CONSTRAINT "path_steps_from_level_range" CHECK("path_steps"."from_level" BETWEEN 0 AND 5),
	CONSTRAINT "path_steps_to_level_range" CHECK("path_steps"."to_level" BETWEEN 1 AND 5),
	CONSTRAINT "path_steps_level_goes_up" CHECK("path_steps"."to_level" > "path_steps"."from_level"),
	CONSTRAINT "path_steps_hours_positive" CHECK("path_steps"."hours" > 0),
	CONSTRAINT "path_steps_reason_values" CHECK("path_steps"."reason" IN ('goal', 'prerequisite', 'added-by-user')),
	CONSTRAINT "path_steps_status_values" CHECK("path_steps"."status" IN ('todo', 'done', 'skipped'))
);--> statement-breakpoint
CREATE UNIQUE INDEX `path_steps_path_position_unique` ON `path_steps` (`path_id`,`position`);
