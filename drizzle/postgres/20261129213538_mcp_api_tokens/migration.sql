CREATE TABLE "mcp_api_token" (
	"id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_prefix" text NOT NULL,
	"token_hash" text NOT NULL,
	"auth_version" integer NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_api_token_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_api_token_hash_unique" ON "mcp_api_token" ("token_hash");--> statement-breakpoint
CREATE INDEX "mcp_api_token_user_idx" ON "mcp_api_token" ("organization_id","user_id","created_at","id");--> statement-breakpoint
ALTER TABLE "mcp_api_token" ADD CONSTRAINT "mcp_api_token_user_id_app_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mcp_api_token" ADD CONSTRAINT "mcp_api_token_organization_id_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id");