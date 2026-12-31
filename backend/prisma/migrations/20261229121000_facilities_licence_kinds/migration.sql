-- The licence kinds take the names of the shared rules (LICENCE_KINDS in shared/src/facilities-compliance-rules.js): the first migration of this slice named six of them differently.
-- Renaming a value of an enum keeps every row that uses it (none exist yet) and the CHECKs, which do not mention a kind.
ALTER TYPE "fac_licence_kind" RENAME VALUE 'POLLUTION_CONSENT' TO 'POLLUTION_CONTROL';
ALTER TYPE "fac_licence_kind" RENAME VALUE 'BMW_AUTHORISATION' TO 'BIOMEDICAL_WASTE';
ALTER TYPE "fac_licence_kind" RENAME VALUE 'RADIATION_AERB' TO 'RADIATION';
ALTER TYPE "fac_licence_kind" RENAME VALUE 'DRUG_LICENCE' TO 'DRUG';
ALTER TYPE "fac_licence_kind" RENAME VALUE 'NDPS_LICENCE' TO 'NDPS';
ALTER TYPE "fac_licence_kind" RENAME VALUE 'LIFT_LICENCE' TO 'LIFT';
ALTER TYPE "fac_licence_kind" RENAME VALUE 'TRADE_LICENCE' TO 'TRADE';
