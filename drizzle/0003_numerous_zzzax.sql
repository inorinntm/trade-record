CREATE TABLE `market_bars` (
	`id` text PRIMARY KEY NOT NULL,
	`ticker` text NOT NULL,
	`interval` text NOT NULL,
	`bar_time` text NOT NULL,
	`open` text NOT NULL,
	`high` text NOT NULL,
	`low` text NOT NULL,
	`close` text NOT NULL,
	`vwap` text,
	`volume` text NOT NULL,
	`source` text NOT NULL,
	`fetched_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `executions` ADD `benchmark_price` text;--> statement-breakpoint
ALTER TABLE `executions` ADD `benchmark_source` text;--> statement-breakpoint
ALTER TABLE `executions` ADD `benchmark_at` text;