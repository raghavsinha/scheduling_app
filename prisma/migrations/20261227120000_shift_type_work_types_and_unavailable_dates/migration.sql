-- Dates a person can't work at all in an availability period.
ALTER TABLE "user_availability" ADD COLUMN     "unavailable_dates" DATE[] DEFAULT ARRAY[]::DATE[];

-- Which work types may staff each shift type.
CREATE TABLE "shift_type_work_types" (
    "store_id" UUID NOT NULL,
    "shift_type_id" UUID NOT NULL,
    "work_type_id" UUID NOT NULL,

    CONSTRAINT "shift_type_work_types_pkey" PRIMARY KEY ("shift_type_id","work_type_id")
);

CREATE INDEX "shift_type_work_types_store_id_idx" ON "shift_type_work_types"("store_id");
CREATE INDEX "shift_type_work_types_work_type_id_idx" ON "shift_type_work_types"("work_type_id");

ALTER TABLE "shift_type_work_types" ADD CONSTRAINT "shift_type_work_types_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shift_type_work_types" ADD CONSTRAINT "shift_type_work_types_shift_type_id_fkey" FOREIGN KEY ("shift_type_id") REFERENCES "shift_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shift_type_work_types" ADD CONSTRAINT "shift_type_work_types_work_type_id_fkey" FOREIGN KEY ("work_type_id") REFERENCES "work_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: every existing shift type may be staffed by every current (unarchived) work type of its
-- store, so nothing changes until an admin narrows a list.
INSERT INTO "shift_type_work_types" ("store_id", "shift_type_id", "work_type_id")
SELECT st."store_id", st."id", wt."id"
FROM "shift_types" st
JOIN "work_types" wt ON wt."store_id" = st."store_id" AND wt."archived" = false;
