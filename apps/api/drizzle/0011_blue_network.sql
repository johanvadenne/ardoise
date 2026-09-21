CREATE TABLE "fcm_tokens" (
	"token" text NOT NULL,
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fcm_tokens_token_group_id_pk" PRIMARY KEY("token","group_id")
);
