-- The stamp trigger (his_stamp) of stock_balance runs with the caller's search_path, and the ledger guard that
-- inserts the balance had only pg_catalog, so his_current_user_id() was not found. Give the guard public too (every
-- object in it is already schema-qualified, as his_audit does).
CREATE OR REPLACE FUNCTION stock_ledger_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  src record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'the stock ledger is append-only' USING ERRCODE = 'HIS17';
  END IF;
  IF NEW.reason = 'RECEIPT' THEN
    SELECT l.batch_id, l.quantity AS qty, r.store_id INTO src
      FROM public.goods_receipt_line l JOIN public.goods_receipt r ON r.id = l.receipt_id WHERE l.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id OR NEW.quantity <> src.qty THEN
      RAISE EXCEPTION 'a receipt movement is the quantity of its receipt line' USING ERRCODE = 'HIS17';
    END IF;
  ELSE
    SELECT x.batch_id, x.quantity AS qty, d.store_id, d.status INTO src
      FROM public.dispense_line_batch x JOIN public.dispense_line l ON l.id = x.line_id JOIN public.dispense d ON d.id = l.dispense_id
     WHERE x.id = NEW.source_id;
    IF NOT FOUND OR src.batch_id <> NEW.batch_id OR src.store_id <> NEW.store_id THEN
      RAISE EXCEPTION 'a dispense movement is of its dispense line''s batch and store' USING ERRCODE = 'HIS17';
    END IF;
    IF NEW.reason = 'DISPENSE' THEN
      IF NEW.quantity <> -src.qty OR src.status <> 'PREPARED' THEN
        RAISE EXCEPTION 'a dispense takes the line''s quantity out while the dispense is prepared' USING ERRCODE = 'HIS17';
      END IF;
    ELSE
      IF NEW.quantity <> src.qty OR src.status <> 'CANCELLED'
         OR NOT EXISTS (SELECT 1 FROM public.stock_ledger k WHERE k.reason = 'DISPENSE' AND k.source_id = NEW.source_id) THEN
        RAISE EXCEPTION 'a cancelled dispense puts back exactly what it took out' USING ERRCODE = 'HIS17';
      END IF;
    END IF;
  END IF;
  INSERT INTO public.stock_balance (store_id, batch_id, on_hand, created_by_id) VALUES (NEW.store_id, NEW.batch_id, NEW.quantity, public.his_current_user_id())
    ON CONFLICT (store_id, batch_id) DO UPDATE SET on_hand = public.stock_balance.on_hand + EXCLUDED.on_hand;
  RETURN NEW;
END $$;
