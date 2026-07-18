CREATE TABLE `trading_integrations` (
	`id` text PRIMARY KEY NOT NULL,
	`ibkr_live_flex_token` text,
	`ibkr_live_flex_query_id` text,
	`ibkr_paper_flex_token` text,
	`ibkr_paper_flex_query_id` text,
	`ibkr_flex_timezone` text DEFAULT 'America/New_York' NOT NULL,
	`trade_ai_provider` text DEFAULT 'OpenRouter' NOT NULL,
	`trade_ai_api_base` text DEFAULT 'https://openrouter.ai/api/v1' NOT NULL,
	`trade_ai_api_key` text,
	`trade_ai_model` text DEFAULT 'openai/gpt-5.6-luna-pro' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
