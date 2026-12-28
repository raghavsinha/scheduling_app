-- Each member gets a colour per store (used by the week's spreadsheet view; admins change it on Team).
-- Existing members get the palette in order of joining, per store, so a store's people start out distinct.
ALTER TABLE "store_users" ADD COLUMN "color" VARCHAR(7);
UPDATE "store_users" AS su SET "color" = (ARRAY['#800080', '#000066', '#9900ff', '#e6c300', '#0000d4', '#cc0099', '#319b7a', '#ff0000', '#558ed5', '#808080', '#0ae4a1', '#cc66ff', '#fba3e6', '#abb5f3', '#5dc1b5', '#ffc000', '#c95f35', '#006600', '#ff0066', '#ff6600', '#9ffb8d', '#a21304', '#404040', '#a5cfc2'])[1 + ((n.rn - 1) % 24)]
FROM (SELECT "store_id", "user_id", row_number() OVER (PARTITION BY "store_id" ORDER BY "joined_at", "user_id") AS rn FROM "store_users") AS n
WHERE su."store_id" = n."store_id" AND su."user_id" = n."user_id";
ALTER TABLE "store_users" ALTER COLUMN "color" SET NOT NULL;
