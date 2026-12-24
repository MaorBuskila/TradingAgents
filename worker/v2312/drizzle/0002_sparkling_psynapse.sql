CREATE TABLE `ta_audits` (
	`symbol` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`completed` integer NOT NULL,
	`conclusion` text NOT NULL,
	`reports` text NOT NULL
);
