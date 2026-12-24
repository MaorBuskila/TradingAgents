CREATE TABLE `alpaca_check` (
	`id` integer PRIMARY KEY NOT NULL,
	`generation` integer NOT NULL,
	`blocked_until` integer NOT NULL,
	`latest` text,
	`usable` text
);
