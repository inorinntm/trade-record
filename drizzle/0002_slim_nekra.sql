CREATE TABLE `account_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`currency` text DEFAULT 'HKD' NOT NULL,
	`net_liquidation` text NOT NULL,
	`cash` text NOT NULL,
	`stock` text NOT NULL,
	`report_date` text NOT NULL,
	`synced_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
