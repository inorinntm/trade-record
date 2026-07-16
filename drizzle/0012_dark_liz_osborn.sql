CREATE TABLE IF NOT EXISTS `research_financial_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`provider` text NOT NULL,
	`period_type` text NOT NULL,
	`source_url` text NOT NULL,
	`currency` text NOT NULL,
	`payload` text NOT NULL,
	`data_hash` text NOT NULL,
	`ai_analysis` text,
	`ai_input_hash` text,
	`error_message` text,
	`fetched_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `research_financial_snapshots_company_provider_period_uq` ON `research_financial_snapshots` (`company_id`,`provider`,`period_type`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `research_financial_snapshots_expiry_idx` ON `research_financial_snapshots` (`expires_at`);
