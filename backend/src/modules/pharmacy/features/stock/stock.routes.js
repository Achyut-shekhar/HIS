// Stock side of the pharmacy (spec slice 8, section 4). Logged: ids, codes and counts, never names.
//   GET  /pharmacy/vendors            pharmacy.receipt.create
//   GET  /pharmacy/stores             pharmacy.receipt.create   the stores a receipt may go into
//   GET  /pharmacy/receipt-items?q=&storeCode=  pharmacy.receipt.create   items a receipt may hold (OT store: also consumables, implants)
//   POST /pharmacy/goods-receipts    pharmacy.receipt.create (Idempotency-Key)
//   GET  /pharmacy/goods-receipts     pharmacy.stock.read   (and /:id)
//   GET  /pharmacy/stock?q=           pharmacy.stock.read
//   GET  /pharmacy/near-expiry        pharmacy.stock.read
import express from "express";
import { hospitalDate } from "@his/shared/dates";
import { goodsReceiptIdParams, goodsReceiptRequest, nearExpiryQuery, receiptItemsQuery, stockQuery } from "@his/shared/contracts/pharmacy";
import { emptyRequest } from "@his/shared/contracts/common";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { requireIdempotencyKey } from "#platform/idempotency/index.js";
import { createGoodsReceipt, getGoodsReceipt, getNearExpiry, getStock, GOODS_RECEIPT_SCOPE, listGoodsReceipts, listReceiptStores, listVendors, searchReceiptItems } from "./stock.service.js";

export function stockRoutes({ prisma, now }) {
  const receive = requirePermission("pharmacy.receipt.create", { hospitalWide: true });
  const read = requirePermission("pharmacy.stock.read", { hospitalWide: true });
  const today = () => hospitalDate(now());

  return express
    .Router()
    .get("/vendors", receive, validate({ query: emptyRequest }), async (_req, res) => {
      res.json(await listVendors(prisma));
    })
    .get("/stores", receive, validate({ query: emptyRequest }), async (_req, res) => {
      res.json(await listReceiptStores(prisma));
    })
    .get("/receipt-items", receive, validate({ query: receiptItemsQuery }), async (req, res) => {
      res.json(await searchReceiptItems(prisma, res.locals.query));
    })
    .post("/goods-receipts", receive, validate({ body: goodsReceiptRequest }), requireIdempotencyKey(GOODS_RECEIPT_SCOPE), async (req, res) => {
      const out = await createGoodsReceipt({ prisma, ctx: requestContext(req, res), idem: res.locals.idempotency, body: req.body, today: today() });
      req.log.info({ action: "pharmacy-goods-received", receiptId: out.receipt.id, lines: out.receipt.lineCount, replayed: out.replayed }, "Goods received");
      res.setHeader("Location", `/api/v1/pharmacy/goods-receipts/${out.receipt.id}`);
      if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
      res.status(out.status).json({ receipt: out.receipt });
    })
    .get("/goods-receipts", read, validate({ query: emptyRequest }), async (_req, res) => {
      res.json(await listGoodsReceipts(prisma));
    })
    .get("/goods-receipts/:id", read, validate({ params: goodsReceiptIdParams, query: emptyRequest }), async (req, res) => {
      res.json(await getGoodsReceipt({ prisma, ctx: requestContext(req, res), id: req.params.id }));
    })
    .get("/stock", read, validate({ query: stockQuery }), async (req, res) => {
      res.json(await getStock(prisma, res.locals.query.q, res.locals.query.storeCode, req.auth));
    })
    .get("/near-expiry", read, validate({ query: nearExpiryQuery }), async (req, res) => {
      res.json(await getNearExpiry(prisma, today(), res.locals.query.storeCode, req.auth));
    });
}
