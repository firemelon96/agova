-- Each PayMongo connection's webhook gets its own address, so its own signing secret.
-- Connections made before keep NULL and their address without the token.
ALTER TABLE "organization_gateway" ADD COLUMN "webhookToken" TEXT;
