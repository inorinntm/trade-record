ALTER TABLE `account_snapshots` ADD `account_mode` text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE `executions` ADD `account_mode` text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `account_mode` text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_runs` ADD `account_mode` text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE `trades` ADD `account_mode` text DEFAULT 'live' NOT NULL;