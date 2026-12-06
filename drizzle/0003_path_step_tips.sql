-- Edited by hand: drizzle-kit's version copied the three new columns from the
-- old table, which does not have them. Old steps get no tip.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_path_steps` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path_id` text NOT NULL,
	`position` integer NOT NULL,
	`skill_id` integer NOT NULL,
	`from_level` integer NOT NULL,
	`to_level` integer NOT NULL,
	`hours` integer NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	`tip` text,
	`tip_reason` text,
	`planned_hours` integer,
	FOREIGN KEY (`path_id`) REFERENCES `paths`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "path_steps_position_positive" CHECK("__new_path_steps"."position" >= 1),
	CONSTRAINT "path_steps_from_level_range" CHECK("__new_path_steps"."from_level" BETWEEN 0 AND 5),
	CONSTRAINT "path_steps_to_level_range" CHECK("__new_path_steps"."to_level" BETWEEN 1 AND 5),
	CONSTRAINT "path_steps_level_goes_up" CHECK("__new_path_steps"."to_level" > "__new_path_steps"."from_level"),
	CONSTRAINT "path_steps_hours_positive" CHECK("__new_path_steps"."hours" > 0),
	CONSTRAINT "path_steps_reason_values" CHECK("__new_path_steps"."reason" IN ('goal', 'prerequisite', 'added-by-user')),
	CONSTRAINT "path_steps_status_values" CHECK("__new_path_steps"."status" IN ('todo', 'done', 'skipped')),
	CONSTRAINT "path_steps_tip_fields" CHECK(("__new_path_steps"."tip" IS NULL AND "__new_path_steps"."tip_reason" IS NULL AND "__new_path_steps"."planned_hours" IS NULL)
				OR ("__new_path_steps"."tip" IS 'skip' AND coalesce("__new_path_steps"."tip_reason", '') <> '' AND "__new_path_steps"."planned_hours" IS NULL)
				OR ("__new_path_steps"."tip" IS 'shorten' AND coalesce("__new_path_steps"."tip_reason", '') <> ''
					AND coalesce("__new_path_steps"."planned_hours", 0) > "__new_path_steps"."hours" AND "__new_path_steps"."hours" * 2 >= "__new_path_steps"."planned_hours"))
);
--> statement-breakpoint
INSERT INTO `__new_path_steps`("id", "path_id", "position", "skill_id", "from_level", "to_level", "hours", "reason", "status") SELECT "id", "path_id", "position", "skill_id", "from_level", "to_level", "hours", "reason", "status" FROM `path_steps`;--> statement-breakpoint
DROP TABLE `path_steps`;--> statement-breakpoint
ALTER TABLE `__new_path_steps` RENAME TO `path_steps`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `path_steps_path_position_unique` ON `path_steps` (`path_id`,`position`);