-- Slice 26: the procedure master's key is its code (as the ICD-10 master's), so its audit rows carry the code as the row id.
DROP TRIGGER his_audit ON procedure_code;
CREATE TRIGGER his_audit AFTER INSERT OR UPDATE ON procedure_code FOR EACH ROW EXECUTE FUNCTION his_audit('code');
