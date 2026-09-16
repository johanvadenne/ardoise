CREATE TABLE IF NOT EXISTS "member_emails" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_emails_group_id_member_id_pk" PRIMARY KEY("group_id","member_id"),
	CONSTRAINT "member_emails_token_unique" UNIQUE("token")
);
