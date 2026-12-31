// The asset register under /facilities (the paths and shapes are the header of shared/src/contracts/facilities.js). Every route needs the permission; reach (which assets) and kind
// (which kind may be written) are decided in the service from the caller's roles. A guessed id answers 404.
//   POST /assets (IK)  POST /assets/search  GET /assets/:id  PATCH /assets/:id  POST /assets/:id/retire  GET /assets/:id/machine-options  PUT /assets/:id/radiology-machine
//   POST /assets/:id/contracts (IK)  PATCH /contracts/:id  POST /lookups/vendors
import express from "express";
import {
  assetIdParams,
  assetsSearchRequest,
  contractIdParams,
  createAssetRequest,
  createContractRequest,
  linkMachineRequest,
  retireAssetRequest,
  updateAssetRequest,
  updateContractRequest,
  vendorPickerRequest,
} from "@his/shared/contracts/facilities";
import { requirePermission } from "#platform/authz/permissions.js";
import { requestContext } from "#platform/http/context.js";
import { validate } from "#platform/http/validate.js";
import { fingerprint, requireIdempotencyKey } from "#platform/idempotency/index.js";
import { loadCaller } from "../../internal/facilities-common.js";
import * as svc from "./assets.service.js";

const withPathInFingerprint = (scope) => (req, res, next) => {
  res.locals.idempotency = Object.freeze({ ...res.locals.idempotency, requestHash: fingerprint(scope, { id: req.params.id, ...req.body }) });
  next();
};
const replay = (res, out) => out.replayed && res.setHeader("Idempotent-Replayed", "true");

export function assetsRoutes({ prisma, now }) {
  const read = requirePermission("facilities.asset.read");
  const manage = requirePermission("facilities.asset.manage");
  const caller = async (req, res, next) => {
    res.locals.caller = await loadCaller(prisma, req);
    next();
  };
  return express
    .Router()
    .post("/assets", manage, validate({ body: createAssetRequest }), requireIdempotencyKey(svc.ASSET_SCOPE), caller, async (req, res) => {
      const out = await svc.createAsset({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, body: req.body, now });
      req.log.info({ action: "facilities-asset-created", assetId: out.asset.id, code: out.asset.code, replayed: out.replayed }, "Asset added");
      replay(res, out);
      res.status(out.status).json({ asset: out.asset });
    })
    .post("/assets/search", read, validate({ body: assetsSearchRequest }), caller, async (req, res) => {
      res.json(await svc.searchAssets({ prisma, caller: res.locals.caller, body: req.body, now }));
    })
    .get("/assets/:id", read, validate({ params: assetIdParams }), caller, async (req, res) => {
      res.json(await svc.getAsset({ prisma, caller: res.locals.caller, id: req.params.id, now }));
    })
    .patch("/assets/:id", manage, validate({ params: assetIdParams, body: updateAssetRequest }), caller, async (req, res) => {
      const out = await svc.updateAsset({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-asset-updated", assetId: req.params.id }, "Asset updated");
      res.json(out);
    })
    .post("/assets/:id/retire", manage, validate({ params: assetIdParams, body: retireAssetRequest }), caller, async (req, res) => {
      const out = await svc.retireAsset({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-asset-retired", assetId: req.params.id }, "Asset retired");
      res.json(out);
    })
    .get("/assets/:id/machine-options", manage, validate({ params: assetIdParams }), caller, async (req, res) => {
      res.json(await svc.machineOptions({ prisma, caller: res.locals.caller, id: req.params.id }));
    })
    .put("/assets/:id/radiology-machine", manage, validate({ params: assetIdParams, body: linkMachineRequest }), caller, async (req, res) => {
      const out = await svc.linkMachine({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-asset-machine-linked", assetId: req.params.id, machineId: req.body.machineId }, "Asset machine link changed");
      res.json(out);
    })
    .post(
      "/assets/:id/contracts",
      manage,
      validate({ params: assetIdParams, body: createContractRequest }),
      requireIdempotencyKey(svc.CONTRACT_SCOPE),
      withPathInFingerprint(svc.CONTRACT_SCOPE),
      caller,
      async (req, res) => {
        const out = await svc.createContract({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, idem: res.locals.idempotency, assetId: req.params.id, body: req.body, now });
        req.log.info({ action: "facilities-contract-created", assetId: req.params.id, contractId: out.contract.id, replayed: out.replayed }, "Contract recorded");
        replay(res, out);
        res.status(out.status).json({ contract: out.contract });
      },
    )
    .patch("/contracts/:id", manage, validate({ params: contractIdParams, body: updateContractRequest }), caller, async (req, res) => {
      const out = await svc.updateContract({ prisma, ctx: requestContext(req, res), caller: res.locals.caller, id: req.params.id, body: req.body, now });
      req.log.info({ action: "facilities-contract-updated", contractId: req.params.id }, "Contract updated");
      res.json(out);
    })
    .post("/lookups/vendors", manage, validate({ body: vendorPickerRequest }), async (req, res) => {
      res.json(await svc.vendorPicker({ prisma, body: req.body }));
    });
}
