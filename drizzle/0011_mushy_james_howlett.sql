CREATE TABLE `research_inbox_items` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`item_type` text NOT NULL,
	`severity` text NOT NULL,
	`title` text NOT NULL,
	`summary` text,
	`reason` text NOT NULL,
	`event_at` text NOT NULL,
	`document_id` text,
	`claim_id` text,
	`claim_relation_id` text,
	`catalyst_id` text,
	`risk_id` text,
	`dedupe_key` text NOT NULL,
	`status` text DEFAULT 'UNREAD' NOT NULL,
	`requires_action` integer DEFAULT false NOT NULL,
	`read_at` text,
	`acknowledged_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`claim_relation_id`) REFERENCES `research_claim_relations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`catalyst_id`) REFERENCES `research_catalysts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`risk_id`) REFERENCES `research_risks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_inbox_dedupe_uq` ON `research_inbox_items` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `research_inbox_status_severity_event_idx` ON `research_inbox_items` (`status`,`severity`,`event_at`);--> statement-breakpoint
CREATE INDEX `research_inbox_company_status_event_idx` ON `research_inbox_items` (`company_id`,`status`,`event_at`);--> statement-breakpoint
CREATE TABLE `research_monitoring_checkpoints` (
	`company_id` text PRIMARY KEY NOT NULL,
	`baseline_at` text NOT NULL,
	`last_opened_at` text,
	`last_reviewed_at` text,
	`last_auto_sync_at` text,
	`monitoring_status` text DEFAULT 'ACTIVE' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `research_monitoring_status_sync_idx` ON `research_monitoring_checkpoints` (`monitoring_status`,`last_auto_sync_at`);