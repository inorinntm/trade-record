CREATE TABLE `app_users` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_subject` text NOT NULL,
	`email` text NOT NULL,
	`display_name` text NOT NULL,
	`avatar_url` text,
	`created_at` text NOT NULL,
	`last_login_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_users_provider_subject_unique` ON `app_users` (`provider_subject`);--> statement-breakpoint
CREATE INDEX `app_users_email_idx` ON `app_users` (`email`);