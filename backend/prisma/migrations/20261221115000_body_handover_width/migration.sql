-- ip_body_handover.handed_to is "RELATIVES" (9 characters), which the first definition did not fit.
ALTER TABLE "ip_body_handover" ALTER COLUMN "handed_to" SET DATA TYPE VARCHAR(9);
