CREATE TABLE "member_ibans" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"sealed_iban" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_ibans_group_id_member_id_pk" PRIMARY KEY("group_id","member_id")
);
