-- Preferred shifts a week become a range. The old single number becomes both ends, so no answer changes meaning.
ALTER TABLE "user_availability" RENAME COLUMN "preferred_num_shifts" TO "preferred_min_shifts";
ALTER TABLE "user_availability" ADD COLUMN "preferred_max_shifts" INTEGER;
UPDATE "user_availability" SET "preferred_max_shifts" = "preferred_min_shifts";
