CREATE TABLE `gap_choices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` text NOT NULL,
	`skill_id` integer NOT NULL,
	`choice` text NOT NULL,
	`target_level` integer,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "gap_choices_choice_values" CHECK("gap_choices"."choice" IN ('add', 'remove')),
	CONSTRAINT "gap_choices_target_level_for_add_only" CHECK(("gap_choices"."choice" = 'add' AND "gap_choices"."target_level" IS NOT NULL AND "gap_choices"."target_level" BETWEEN 1 AND 5) OR ("gap_choices"."choice" = 'remove' AND "gap_choices"."target_level" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gap_choices_profile_skill_unique` ON `gap_choices` (`profile_id`,`skill_id`);