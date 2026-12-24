CREATE TABLE `ta_history` (
	`symbol` text PRIMARY KEY NOT NULL,
	`bars` text NOT NULL,
	`captured` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ta_samples` (
	`slot` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`phase` text NOT NULL,
	`state` text NOT NULL,
	`attempt` integer NOT NULL,
	`expires` integer NOT NULL,
	`token` text NOT NULL,
	`captured` text,
	`payload` text
);
