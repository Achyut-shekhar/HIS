-- Facilities (slice 32, E3): moving an asset to another unit or place is an edit with a reason. The reason is kept in fac_asset_move (insert only), one row per move, written in the same
-- transaction as the asset's change.

-- CreateTable
CREATE TABLE "fac_asset_move" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "asset_id" UUID NOT NULL,
    "from_unit_id" UUID NOT NULL,
    "to_unit_id" UUID NOT NULL,
    "from_place" VARCHAR(120) NOT NULL,
    "to_place" VARCHAR(120) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "fac_asset_move_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fac_asset_move_asset_id_idx" ON "fac_asset_move"("asset_id");

-- AddForeignKey
ALTER TABLE "fac_asset_move" ADD CONSTRAINT "fac_asset_move_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE fac_asset_move
  ADD CONSTRAINT fac_asset_move_reason CHECK (char_length(btrim(reason)) >= 10),
  ADD CONSTRAINT fac_asset_move_changes CHECK (from_unit_id <> to_unit_id OR from_place <> to_place);
SELECT his_enable_audit('fac_asset_move', 'full');
GRANT SELECT, INSERT ON fac_asset_move TO his_app;
GRANT SELECT ON fac_asset_move TO his_report;

-- Insert only, and only for an asset that is not retired (HIS41).
CREATE FUNCTION fac_asset_move_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  st public.fac_asset_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'the record of a move is never changed' USING ERRCODE = 'HIS41'; END IF;
  SELECT a.status INTO st FROM public.fac_asset a WHERE a.id = NEW.asset_id;
  IF st = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset is not moved' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fac_asset_move_guard() FROM PUBLIC;
CREATE TRIGGER fac_asset_move_guard BEFORE INSERT OR UPDATE OR DELETE ON fac_asset_move FOR EACH ROW EXECUTE FUNCTION fac_asset_move_guard();
