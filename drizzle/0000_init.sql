CREATE TABLE `path_steps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path_id` text NOT NULL,
	`position` integer NOT NULL,
	`skill_id` integer NOT NULL,
	`from_level` integer NOT NULL,
	`to_level` integer NOT NULL,
	`hours` integer NOT NULL,
	`reason` text,
	FOREIGN KEY (`path_id`) REFERENCES `paths`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "path_steps_position_positive" CHECK("path_steps"."position" >= 1),
	CONSTRAINT "path_steps_from_level_range" CHECK("path_steps"."from_level" BETWEEN 0 AND 5),
	CONSTRAINT "path_steps_to_level_range" CHECK("path_steps"."to_level" BETWEEN 1 AND 5),
	CONSTRAINT "path_steps_level_goes_up" CHECK("path_steps"."to_level" > "path_steps"."from_level"),
	CONSTRAINT "path_steps_hours_positive" CHECK("path_steps"."hours" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `path_steps_path_position_unique` ON `path_steps` (`path_id`,`position`);--> statement-breakpoint
CREATE TABLE `paths` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`goal` text NOT NULL,
	`total_hours` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "paths_total_hours_not_negative" CHECK("paths"."total_hours" >= 0),
	CONSTRAINT "paths_goal_is_json" CHECK(json_valid("paths"."goal"))
);
--> statement-breakpoint
CREATE TABLE `profile_skills` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` text NOT NULL,
	`skill_id` integer,
	`custom_name` text,
	`level` integer NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "profile_skills_level_range" CHECK("profile_skills"."level" BETWEEN 1 AND 5),
	CONSTRAINT "profile_skills_id_or_custom_name" CHECK(("profile_skills"."skill_id" IS NULL) <> ("profile_skills"."custom_name" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_skills_profile_skill_unique` ON `profile_skills` (`profile_id`,`skill_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `profile_skills_profile_custom_name_unique` ON `profile_skills` (`profile_id`,`custom_name`);--> statement-breakpoint
CREATE TABLE `profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`years_experience` integer NOT NULL,
	`weekly_hours` integer NOT NULL,
	`goal` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "profiles_years_experience_range" CHECK("profiles"."years_experience" BETWEEN 0 AND 60),
	CONSTRAINT "profiles_weekly_hours_range" CHECK("profiles"."weekly_hours" BETWEEN 1 AND 168),
	CONSTRAINT "profiles_goal_is_json" CHECK(json_valid("profiles"."goal"))
);
