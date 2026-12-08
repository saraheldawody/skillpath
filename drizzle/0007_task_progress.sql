CREATE TABLE `task_progress` (
	`profile_id` text NOT NULL,
	`task_id` text NOT NULL,
	`completed_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "task_progress_task_id_not_empty" CHECK(length("task_progress"."task_id") > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_progress_profile_task_unique` ON `task_progress` (`profile_id`,`task_id`);