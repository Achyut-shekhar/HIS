// The transfer's SQL fragments live in views.js (built with the admission's); this file re-exports them for the transfers feature.
import { transferSql } from "./views.js";
export const TRANSFER_COLUMNS_SQL = transferSql.TRANSFER_COLUMNS;
export const TRANSFER_FROM_SQL = transferSql.TRANSFER_FROM;
