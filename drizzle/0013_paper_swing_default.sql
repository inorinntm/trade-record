UPDATE `trades`
SET `strategy` = 'Swing', `updated_at` = CURRENT_TIMESTAMP
WHERE `account_mode` = 'paper' AND `strategy` = 'Unclassified';
