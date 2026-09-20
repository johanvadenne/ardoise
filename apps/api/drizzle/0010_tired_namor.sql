-- La clé primaire portait sur l'endpoint seul. Or un endpoint appartient au
-- navigateur, pas au groupe : ouvrir un second groupe écrasait la ligne du
-- premier, et l'on ne recevait plus de notifications que du dernier groupe
-- visité. Rien ne le signalait.
ALTER TABLE "push_subscriptions" DROP CONSTRAINT "push_subscriptions_pkey";--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_endpoint_group_id_pk" PRIMARY KEY("endpoint","group_id");
