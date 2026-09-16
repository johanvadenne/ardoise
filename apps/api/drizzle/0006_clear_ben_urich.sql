CREATE TABLE "revoked_devices" (
	"device_id" uuid PRIMARY KEY NOT NULL,
	"group_id" uuid NOT NULL,
	"revoked_at" timestamp with time zone DEFAULT now() NOT NULL
);
