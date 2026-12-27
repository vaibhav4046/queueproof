CREATE TABLE `linear_connections` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`encrypted_access_token` text NOT NULL,
	`encrypted_refresh_token` text,
	`expires_at` text NOT NULL,
	`scope` text NOT NULL,
	`status` text DEFAULT 'connected' NOT NULL,
	`connected_by` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `linear_oauth_states` (
	`state_hash` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_id` text NOT NULL,
	`encrypted_code_verifier` text NOT NULL,
	`expires_at` text NOT NULL,
	`consumed_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_triage` (
	`workspace_id` text NOT NULL,
	`task_key` text NOT NULL,
	`state` text NOT NULL,
	`version` integer NOT NULL,
	`evidence_keys_json` text NOT NULL,
	`actor_id` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`workspace_id`, `task_key`)
);
