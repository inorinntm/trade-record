ALTER TABLE `reviews` ADD `emotion_tag` text DEFAULT '平静' NOT NULL;--> statement-breakpoint
ALTER TABLE `reviews` ADD `mistake_tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `reviews` ADD `strength_tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `reviews` ADD `rule_violation` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `reviews` ADD `summary` text DEFAULT '' NOT NULL;