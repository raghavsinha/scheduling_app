-- Identity moves to Cognito: passwords and usernames are no longer stored here.
DROP INDEX "users_username_key";
ALTER TABLE "users" DROP COLUMN "username",
DROP COLUMN "password_hash",
ADD COLUMN "cognito_sub" TEXT;

-- Emails are matched case-insensitively by storing them lowercase.
UPDATE "users" SET "email" = lower("email");

CREATE UNIQUE INDEX "users_cognito_sub_key" ON "users"("cognito_sub");
