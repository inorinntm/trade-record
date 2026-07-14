CREATE TABLE `attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`trade_id` text,
	`review_id` text,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`object_key` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`trade_id`) REFERENCES `trades`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`review_id`) REFERENCES `reviews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attachments_object_key_unique` ON `attachments` (`object_key`);--> statement-breakpoint
CREATE TABLE `executions` (
	`id` text PRIMARY KEY NOT NULL,
	`trade_id` text NOT NULL,
	`order_id` text NOT NULL,
	`ticker` text NOT NULL,
	`executed_at_utc` text NOT NULL,
	`executed_at_local` text NOT NULL,
	`side` text NOT NULL,
	`quantity` text NOT NULL,
	`order_type` text NOT NULL,
	`tif` text NOT NULL,
	`planned_price` text,
	`final_limit_price` text,
	`bid` text,
	`ask` text,
	`fill_price` text NOT NULL,
	`commission` text NOT NULL,
	`exchange` text DEFAULT '' NOT NULL,
	`fx_rate` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`trade_id`) REFERENCES `trades`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `journals` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`market_regime` text DEFAULT '' NOT NULL,
	`spy_qqq_trend` text DEFAULT '' NOT NULL,
	`volatility` text DEFAULT '' NOT NULL,
	`trades_summary` text DEFAULT '' NOT NULL,
	`emotion` text DEFAULT '' NOT NULL,
	`fomo` integer DEFAULT false NOT NULL,
	`rule_violation` integer DEFAULT false NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `journals_date_unique` ON `journals` (`date`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`trade_id` text NOT NULL,
	`side` text NOT NULL,
	`order_type` text DEFAULT 'LMT' NOT NULL,
	`tif` text DEFAULT 'DAY' NOT NULL,
	`planned_price` text,
	`final_limit_price` text,
	`status` text DEFAULT 'filled' NOT NULL,
	`submitted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`trade_id`) REFERENCES `trades`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `price_marks` (
	`ticker` text PRIMARY KEY NOT NULL,
	`price` text NOT NULL,
	`fx_rate` text NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`marked_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`trade_id` text NOT NULL,
	`close_date` text NOT NULL,
	`exit_reason` text NOT NULL,
	`mfe` text,
	`mae` text,
	`plan_adherence` text NOT NULL,
	`setup_quality` integer NOT NULL,
	`entry_quality` integer NOT NULL,
	`risk_discipline` integer NOT NULL,
	`exit_quality` integer NOT NULL,
	`emotion_control` integer NOT NULL,
	`best_decision` text DEFAULT '' NOT NULL,
	`biggest_mistake` text DEFAULT '' NOT NULL,
	`market_reality` text DEFAULT '' NOT NULL,
	`core_learning` text DEFAULT '' NOT NULL,
	`rule_change` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`trade_id`) REFERENCES `trades`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reviews_trade_id_unique` ON `reviews` (`trade_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` text PRIMARY KEY NOT NULL,
	`base_currency` text DEFAULT 'HKD' NOT NULL,
	`timezone` text DEFAULT 'Asia/Tokyo' NOT NULL,
	`initial_cash_hkd` text NOT NULL,
	`default_fx_rate` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `trade_events` (
	`id` text PRIMARY KEY NOT NULL,
	`trade_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`occurred_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`trade_id`) REFERENCES `trades`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `trades` (
	`id` text PRIMARY KEY NOT NULL,
	`ticker` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`strategy` text NOT NULL,
	`direction` text NOT NULL,
	`status` text NOT NULL,
	`setup` text DEFAULT '' NOT NULL,
	`thesis` text DEFAULT '' NOT NULL,
	`catalyst` text DEFAULT '' NOT NULL,
	`holding_period` text DEFAULT '' NOT NULL,
	`planned_entry` text,
	`initial_stop` text,
	`current_stop` text,
	`target_1` text,
	`target_2` text,
	`account_equity_hkd` text NOT NULL,
	`risk_percent` text NOT NULL,
	`position_cap_hkd` text NOT NULL,
	`fx_rate` text NOT NULL,
	`invalidation` text DEFAULT '' NOT NULL,
	`exit_rules` text DEFAULT '' NOT NULL,
	`pre_trade_emotion` text DEFAULT '平静' NOT NULL,
	`confidence` integer DEFAULT 3 NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`thesis_intact` integer DEFAULT true NOT NULL,
	`opened_at` text,
	`closed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
