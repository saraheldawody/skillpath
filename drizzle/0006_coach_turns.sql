CREATE TABLE `coach_turns` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`answer` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "coach_turns_role_values" CHECK("coach_turns"."role" IN ('user', 'assistant')),
	CONSTRAINT "coach_turns_text_length" CHECK(length("coach_turns"."text") BETWEEN 1 AND 2000),
	CONSTRAINT "coach_turns_answer_fields" CHECK(("coach_turns"."role" IS 'user' AND "coach_turns"."answer" IS NULL)
				OR ("coach_turns"."role" IS 'assistant' AND json_valid(coalesce("coach_turns"."answer", ''))))
);
--> statement-breakpoint
CREATE INDEX `coach_turns_profile_order` ON `coach_turns` (`profile_id`,`id`);