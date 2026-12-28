-- Who a message was addressed to beyond its audience: the chosen people (USERS) or work types (WORK_TYPES).
ALTER TABLE "messages" ADD COLUMN "audience_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
