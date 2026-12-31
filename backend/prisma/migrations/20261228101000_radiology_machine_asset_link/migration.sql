-- Facilities (slice 32, E3): a radiology machine may be the biomedical asset of the register. rad_machine gets a nullable, unique asset_id, set and cleared only through the
-- function radiology's index.js exports (facilities calls it in its own transaction). The guard (HIS41) backs it: only a BIOMEDICAL asset, not a retired one.

-- AlterTable
ALTER TABLE "rad_machine" ADD COLUMN "asset_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "rad_machine_asset_id_key" ON "rad_machine"("asset_id");

-- AddForeignKey
ALTER TABLE "rad_machine" ADD CONSTRAINT "rad_machine_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fac_asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

GRANT UPDATE (asset_id) ON rad_machine TO his_app;

CREATE FUNCTION rad_machine_asset_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  a record;
BEGIN
  IF NEW.asset_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.asset_id IS NOT DISTINCT FROM OLD.asset_id THEN RETURN NEW; END IF;
  SELECT x.kind, x.status INTO a FROM public.fac_asset x WHERE x.id = NEW.asset_id;
  IF NOT FOUND OR a.kind <> 'BIOMEDICAL' THEN RAISE EXCEPTION 'only a biomedical asset is an imaging machine' USING ERRCODE = 'HIS41'; END IF;
  IF a.status = 'RETIRED' THEN RAISE EXCEPTION 'a retired asset is not linked to a machine' USING ERRCODE = 'HIS41'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rad_machine_asset_guard() FROM PUBLIC;
CREATE TRIGGER rad_machine_asset_guard BEFORE INSERT OR UPDATE ON rad_machine FOR EACH ROW EXECUTE FUNCTION rad_machine_asset_guard();
