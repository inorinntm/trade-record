CREATE TABLE `research_ai_processing_records` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text,
	`task_type` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`model_version` text,
	`prompt_version` text NOT NULL,
	`input_hash` text NOT NULL,
	`raw_output` text,
	`parsed_output` text,
	`status` text NOT NULL,
	`error_message` text,
	`generated_at` text,
	`reviewed_at` text,
	`reviewed_by_user` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `research_ai_processing_document_task_idx` ON `research_ai_processing_records` (`document_id`,`task_type`,`created_at`);--> statement-breakpoint
CREATE INDEX `research_ai_processing_status_idx` ON `research_ai_processing_records` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `research_ai_processing_input_hash_idx` ON `research_ai_processing_records` (`input_hash`);--> statement-breakpoint
CREATE TABLE `research_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`old_value` text,
	`new_value` text,
	`actor_type` text NOT NULL,
	`actor_label` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `research_audit_logs_entity_idx` ON `research_audit_logs` (`entity_type`,`entity_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `research_audit_logs_created_idx` ON `research_audit_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `research_catalysts` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`catalyst_type` text NOT NULL,
	`expected_date` text,
	`actual_date` text,
	`importance` text NOT NULL,
	`status` text DEFAULT 'UNKNOWN' NOT NULL,
	`related_document_id` text,
	`related_scenario_id` text,
	`expected_outcome` text,
	`outcome_summary` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`related_document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`related_scenario_id`) REFERENCES `research_scenarios`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `research_catalysts_company_status_date_idx` ON `research_catalysts` (`company_id`,`status`,`expected_date`);--> statement-breakpoint
CREATE TABLE `research_claim_relations` (
	`id` text PRIMARY KEY NOT NULL,
	`source_claim_id` text NOT NULL,
	`target_claim_id` text NOT NULL,
	`relation_type` text NOT NULL,
	`explanation` text,
	`confidence` integer DEFAULT 0 NOT NULL,
	`review_status` text DEFAULT 'PENDING' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`source_claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_claim_relations_identity_uq` ON `research_claim_relations` (`source_claim_id`,`target_claim_id`,`relation_type`);--> statement-breakpoint
CREATE INDEX `research_claim_relations_target_idx` ON `research_claim_relations` (`target_claim_id`,`relation_type`,`review_status`);--> statement-breakpoint
CREATE TABLE `research_claim_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`claim_id` text NOT NULL,
	`document_id` text NOT NULL,
	`source_role` text NOT NULL,
	`is_independent_source` integer DEFAULT false NOT NULL,
	`is_original_source` integer DEFAULT false NOT NULL,
	`discovered_at` text NOT NULL,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_claim_sources_claim_document_uq` ON `research_claim_sources` (`claim_id`,`document_id`);--> statement-breakpoint
CREATE INDEX `research_claim_sources_claim_counts_idx` ON `research_claim_sources` (`claim_id`,`is_independent_source`,`is_original_source`);--> statement-breakpoint
CREATE TABLE `research_claims` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`document_id` text NOT NULL,
	`canonical_claim_id` text,
	`claim_text` text NOT NULL,
	`normalized_claim_text` text NOT NULL,
	`claim_type` text NOT NULL,
	`topic` text,
	`confidence` integer DEFAULT 0 NOT NULL,
	`materiality` text DEFAULT 'MEDIUM' NOT NULL,
	`verification_status` text DEFAULT 'UNVERIFIED' NOT NULL,
	`review_status` text DEFAULT 'PENDING' NOT NULL,
	`evidence_quote` text,
	`evidence_location` text,
	`effective_date` text,
	`expires_at` text,
	`first_observed_at` text NOT NULL,
	`last_observed_at` text NOT NULL,
	`user_notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`canonical_claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `research_claims_company_materiality_idx` ON `research_claims` (`company_id`,`materiality`,`last_observed_at`);--> statement-breakpoint
CREATE INDEX `research_claims_document_idx` ON `research_claims` (`document_id`);--> statement-breakpoint
CREATE INDEX `research_claims_canonical_idx` ON `research_claims` (`canonical_claim_id`);--> statement-breakpoint
CREATE INDEX `research_claims_normalized_idx` ON `research_claims` (`normalized_claim_text`);--> statement-breakpoint
CREATE TABLE `research_companies` (
	`id` text PRIMARY KEY NOT NULL,
	`ticker` text NOT NULL,
	`company_name` text NOT NULL,
	`legal_name` text,
	`exchange` text,
	`country` text,
	`sector` text,
	`industry` text,
	`description` text,
	`website` text,
	`investor_relations_url` text,
	`cik` text,
	`research_status` text DEFAULT 'WATCHING' NOT NULL,
	`current_thesis` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`thesis_last_updated_at` text,
	`last_reviewed_at` text,
	`next_review_date` text,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_companies_ticker_uq` ON `research_companies` (`ticker`);--> statement-breakpoint
CREATE UNIQUE INDEX `research_companies_cik_uq` ON `research_companies` (`cik`);--> statement-breakpoint
CREATE INDEX `research_companies_status_review_idx` ON `research_companies` (`research_status`,`next_review_date`);--> statement-breakpoint
CREATE TABLE `research_company_external_ids` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`namespace` text NOT NULL,
	`value` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_company_external_ids_ns_value_uq` ON `research_company_external_ids` (`namespace`,`value`);--> statement-breakpoint
CREATE UNIQUE INDEX `research_company_external_ids_company_ns_uq` ON `research_company_external_ids` (`company_id`,`namespace`);--> statement-breakpoint
CREATE TABLE `research_document_chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`content` text NOT NULL,
	`content_hash` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_document_chunks_document_index_uq` ON `research_document_chunks` (`document_id`,`chunk_index`);--> statement-breakpoint
CREATE INDEX `research_document_chunks_hash_idx` ON `research_document_chunks` (`content_hash`);--> statement-breakpoint
CREATE TABLE `research_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`source_id` text NOT NULL,
	`feed_subscription_id` text,
	`title` text NOT NULL,
	`url` text,
	`canonical_url` text,
	`author` text,
	`published_at` text,
	`imported_at` text NOT NULL,
	`fetched_at` text,
	`raw_text` text NOT NULL,
	`summary` text,
	`document_type` text NOT NULL,
	`source_level_snapshot` text NOT NULL,
	`language` text DEFAULT 'en' NOT NULL,
	`content_hash` text NOT NULL,
	`external_id` text,
	`accession_number` text,
	`original_source_document_id` text,
	`duplicate_group_id` text,
	`processing_status` text DEFAULT 'UNPROCESSED' NOT NULL,
	`review_status` text DEFAULT 'PENDING' NOT NULL,
	`is_primary_source` integer DEFAULT false NOT NULL,
	`raw_object_key` text,
	`mime_type` text,
	`size_bytes` integer,
	`etag` text,
	`last_modified` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`source_id`) REFERENCES `research_sources`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`feed_subscription_id`) REFERENCES `research_feed_subscriptions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`original_source_document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_documents_source_external_uq` ON `research_documents` (`source_id`,`external_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `research_documents_accession_uq` ON `research_documents` (`accession_number`);--> statement-breakpoint
CREATE INDEX `research_documents_company_published_idx` ON `research_documents` (`company_id`,`published_at`);--> statement-breakpoint
CREATE INDEX `research_documents_hash_idx` ON `research_documents` (`content_hash`);--> statement-breakpoint
CREATE INDEX `research_documents_duplicate_group_idx` ON `research_documents` (`duplicate_group_id`);--> statement-breakpoint
CREATE INDEX `research_documents_status_idx` ON `research_documents` (`processing_status`,`review_status`);--> statement-breakpoint
CREATE TABLE `research_feed_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`source_id` text NOT NULL,
	`connector_type` text NOT NULL,
	`feed_url` text NOT NULL,
	`external_company_id` text,
	`cursor` text,
	`etag` text,
	`last_modified` text,
	`poll_interval_minutes` integer DEFAULT 15 NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`last_polled_at` text,
	`last_successful_at` text,
	`next_poll_at` text,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `research_sources`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_feed_subscriptions_company_connector_url_uq` ON `research_feed_subscriptions` (`company_id`,`connector_type`,`feed_url`);--> statement-breakpoint
CREATE INDEX `research_feed_subscriptions_due_idx` ON `research_feed_subscriptions` (`is_enabled`,`next_poll_at`);--> statement-breakpoint
CREATE TABLE `research_fetch_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`subscription_id` text,
	`company_id` text,
	`provider` text NOT NULL,
	`status` text NOT NULL,
	`discovered_count` integer DEFAULT 0 NOT NULL,
	`imported_count` integer DEFAULT 0 NOT NULL,
	`duplicate_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`cursor_before` text,
	`cursor_after` text,
	`error_message` text,
	`started_at` text NOT NULL,
	`completed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`subscription_id`) REFERENCES `research_feed_subscriptions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `research_fetch_runs_subscription_started_idx` ON `research_fetch_runs` (`subscription_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `research_fetch_runs_status_started_idx` ON `research_fetch_runs` (`status`,`started_at`);--> statement-breakpoint
CREATE TABLE `research_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`document_id` text,
	`claim_id` text,
	`scenario_id` text,
	`catalyst_id` text,
	`risk_id` text,
	`content` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scenario_id`) REFERENCES `research_scenarios`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`catalyst_id`) REFERENCES `research_catalysts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`risk_id`) REFERENCES `research_risks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `research_notes_company_created_idx` ON `research_notes` (`company_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `research_review_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`document_id` text,
	`claim_id` text,
	`claim_relation_id` text,
	`scenario_id` text,
	`scenario_evidence_id` text,
	`catalyst_id` text,
	`risk_id` text,
	`task_type` text NOT NULL,
	`title` text NOT NULL,
	`suggestion` text,
	`evidence_snapshot` text,
	`source_level_snapshot` text,
	`materiality` text,
	`priority` text NOT NULL,
	`priority_score` integer NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`due_at` text,
	`snoozed_until` text,
	`resolved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `research_documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`claim_relation_id`) REFERENCES `research_claim_relations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scenario_id`) REFERENCES `research_scenarios`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scenario_evidence_id`) REFERENCES `research_scenario_evidence`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`catalyst_id`) REFERENCES `research_catalysts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`risk_id`) REFERENCES `research_risks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `research_review_tasks_queue_idx` ON `research_review_tasks` (`status`,`priority_score`,`created_at`);--> statement-breakpoint
CREATE INDEX `research_review_tasks_company_idx` ON `research_review_tasks` (`company_id`,`status`,`due_at`);--> statement-breakpoint
CREATE TABLE `research_risks` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`category` text NOT NULL,
	`likelihood` text NOT NULL,
	`severity` text NOT NULL,
	`trend` text DEFAULT 'UNKNOWN' NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`supporting_claim_id` text,
	`last_reviewed_at` text,
	`next_review_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`supporting_claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `research_risks_company_status_severity_idx` ON `research_risks` (`company_id`,`status`,`severity`);--> statement-breakpoint
CREATE INDEX `research_risks_trend_review_idx` ON `research_risks` (`trend`,`next_review_at`);--> statement-breakpoint
CREATE TABLE `research_scenario_evidence` (
	`id` text PRIMARY KEY NOT NULL,
	`scenario_id` text NOT NULL,
	`claim_id` text NOT NULL,
	`impact` text NOT NULL,
	`explanation` text NOT NULL,
	`review_status` text DEFAULT 'PENDING' NOT NULL,
	`is_ai_suggestion` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`scenario_id`) REFERENCES `research_scenarios`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`claim_id`) REFERENCES `research_claims`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_scenario_evidence_identity_uq` ON `research_scenario_evidence` (`scenario_id`,`claim_id`);--> statement-breakpoint
CREATE TABLE `research_scenarios` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`scenario_type` text NOT NULL,
	`title` text NOT NULL,
	`thesis` text NOT NULL,
	`probability` integer NOT NULL,
	`assumptions` text DEFAULT '[]' NOT NULL,
	`information_triggers` text DEFAULT '[]' NOT NULL,
	`invalidation_conditions` text DEFAULT '[]' NOT NULL,
	`expected_developments` text DEFAULT '[]' NOT NULL,
	`time_horizon` text,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`last_reviewed_at` text,
	`next_review_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`company_id`) REFERENCES `research_companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_scenarios_company_type_uq` ON `research_scenarios` (`company_id`,`scenario_type`);--> statement-breakpoint
CREATE INDEX `research_scenarios_review_idx` ON `research_scenarios` (`company_id`,`status`,`next_review_at`);--> statement-breakpoint
CREATE TABLE `research_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`domain` text,
	`source_type` text NOT NULL,
	`credibility_level` text NOT NULL,
	`default_reliability_score` integer DEFAULT 50 NOT NULL,
	`notes` text,
	`is_active` integer DEFAULT true NOT NULL,
	`last_health_check_at` text,
	`last_failure_at` text,
	`failed_link_count` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `research_sources_name_uq` ON `research_sources` (`name`);--> statement-breakpoint
CREATE INDEX `research_sources_level_active_idx` ON `research_sources` (`credibility_level`,`is_active`);--> statement-breakpoint
CREATE INDEX `research_sources_type_idx` ON `research_sources` (`source_type`);