CREATE TABLE `research_document_engagements` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`is_favorite` integer DEFAULT false NOT NULL,
	`is_liked` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_document_engagements_document_uq` ON `research_document_engagements` (`document_id`);--> statement-breakpoint
CREATE TABLE `research_document_translations` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`target_language` text NOT NULL,
	`translated_title` text NOT NULL,
	`translated_summary` text,
	`translated_text` text,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_document_translations_document_language_uq` ON `research_document_translations` (`document_id`,`target_language`);--> statement-breakpoint
CREATE INDEX `research_document_translations_document_idx` ON `research_document_translations` (`document_id`);--> statement-breakpoint
ALTER TABLE `research_documents` ADD `event_at` text;--> statement-breakpoint
ALTER TABLE `research_documents` ADD `event_end_at` text;--> statement-breakpoint
ALTER TABLE `research_documents` ADD `activity_kind` text DEFAULT 'OTHER' NOT NULL;--> statement-breakpoint
ALTER TABLE `research_documents` ADD `date_confidence` text DEFAULT 'UNKNOWN' NOT NULL;--> statement-breakpoint
ALTER TABLE `research_documents` ADD `preview_image_url` text;--> statement-breakpoint
ALTER TABLE `research_documents` ADD `transcript_url` text;--> statement-breakpoint
ALTER TABLE `research_documents` ADD `download_url` text;--> statement-breakpoint
ALTER TABLE `research_documents` ADD `access_mode` text DEFAULT 'FULL_TEXT' NOT NULL;--> statement-breakpoint
CREATE INDEX `research_documents_company_event_idx` ON `research_documents` (`company_id`,`event_at`);