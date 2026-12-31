// Price lists for other features (a feature calls another feature's service,
// never its repository) and for the routes.
import * as repo from "./price-lists.repo.js";

/** Every price list as PriceListSummary, the CASH list first, then by code. */
export const listPriceLists = (db) => repo.listPriceLists(db);

/** One price list as PriceListSummary, or null. */
export const findPriceList = (db, id) => repo.findPriceList(db, id);
