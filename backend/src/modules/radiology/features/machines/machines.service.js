// Machines and their downtime (spec R4, Radiology 2). Downtime blocks the calendar; the database refuses it over a booking
// (the exclusion constraint), and the service lists the bookings to move first. A machine's bookings and its downtime serialise
// on the machine's row (bookings take it FOR SHARE, these take it FOR UPDATE), so a booking cannot slip in under a new downtime.
import { PROBLEM } from "@his/shared/problems";
import { pgCode, withTx } from "#platform/db/tx.js";
import { HttpProblem, problems } from "#platform/http/problem.js";
import { idempotent } from "#platform/idempotency/index.js";
import { iso, lockTimeout, person } from "../../internal/radiology-common.js";
import * as repo from "./machines.repo.js";

export const MACHINE_SCOPE = "radiology.machine_create";
export const DOWNTIME_SCOPE = "radiology.downtime_create";

/** A machine as the answers show it. */
// outOfServiceSince (slice 32): set while the machine's biomedical asset has an open breakdown (nothing new is booked on it); null otherwise.
export const machineView = (r) => ({ id: r.id, version: r.version, code: r.code, name: r.name, modality: r.modality, active: r.active, outOfServiceSince: iso(r.outOfServiceSince ?? null) });

/** A downtime as the answers show it. */
export const downtimeView = (r) => ({
  id: r.id,
  version: r.version,
  machineId: r.machineId,
  from: iso(r.startsAt),
  to: iso(r.endsAt),
  reason: r.reason,
  endedAt: iso(r.endedAt),
  createdBy: person(r.createdByStaffId, r.createdByName),
});

/** GET /radiology/machines: { machines }. */
export async function getMachines(prisma) {
  return { machines: (await repo.listMachines(prisma)).map(machineView) };
}

/** POST /radiology/machines: { replayed, status, machine }. 409 machine_code_in_use. */
export async function createMachine({ prisma, ctx, idem, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      let id;
      try {
        id = await repo.insertMachine(tx, body);
      } catch (e) {
        if (pgCode(e) === "23505") throw new HttpProblem(409, PROBLEM.MACHINE_CODE_IN_USE, "A machine with this code already exists");
        throw e;
      }
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, machine: machineView(await repo.machineById(tx, out.resourceId)) };
  });
}

/** PUT /radiology/machines/:id: { machine }. 404; 409 conflict (stale version). */
export async function updateMachine({ prisma, ctx, id, body }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    const m = await repo.lockMachine(tx, id);
    if (!m) throw problems.notFound();
    if (m.version !== body.version) throw problems.conflict();
    if ((await repo.updateMachine(tx, { id, version: m.version, name: body.name, active: body.active })) !== 1) throw new Error("updateMachine: the locked machine did not change");
    return { machine: machineView(await repo.machineById(tx, id)) };
  });
}

/**
 * POST /radiology/machines/:id/downtime: { replayed, status, downtime }. 404; 409 downtime_over_booking { bookingIds } (move
 * those bookings first), slot_taken (it overlaps other downtime).
 */
export async function createDowntime({ prisma, ctx, idem, machineId, body }) {
  return withTx(prisma, ctx, async (tx) => {
    const out = await idempotent(tx, idem, async () => {
      await lockTimeout(tx);
      if (!(await repo.lockMachine(tx, machineId))) throw problems.notFound();
      const blocks = await repo.overlappingBlocks(tx, { machineId, from: body.from, to: body.to });
      const bookingIds = blocks.filter((b) => b.kind === "BOOKING").map((b) => b.bookingId);
      if (bookingIds.length > 0) throw new HttpProblem(409, PROBLEM.DOWNTIME_OVER_BOOKING, "Move the bookings in this period first", { bookingIds });
      if (blocks.length > 0) throw new HttpProblem(409, PROBLEM.SLOT_TAKEN, "The machine already has downtime in this period");
      let id;
      try {
        id = await repo.insertDowntime(tx, { machineId, from: body.from, to: body.to, reason: body.reason });
      } catch (e) {
        if (pgCode(e) === "23P01") throw new HttpProblem(409, PROBLEM.SLOT_TAKEN, "The machine is already taken in this period");
        throw e;
      }
      return { status: 201, resourceId: id };
    });
    return { replayed: out.replayed, status: out.status, downtime: downtimeView(await repo.downtimeById(tx, out.resourceId)) };
  });
}

/** POST /radiology/machines/:id/downtime/:downtimeId/end: { downtime }. 404; 409 conflict (stale version), downtime_not_active. */
export async function endDowntime({ prisma, ctx, machineId, downtimeId, body, now }) {
  return withTx(prisma, ctx, async (tx) => {
    await lockTimeout(tx);
    if (!(await repo.lockMachine(tx, machineId))) throw problems.notFound();
    const d = await repo.lockDowntime(tx, downtimeId);
    if (!d || d.machineId !== machineId) throw problems.notFound();
    if (d.version !== body.version) throw problems.conflict();
    if (d.endedAt || d.endsAt.getTime() <= now.getTime()) throw new HttpProblem(409, PROBLEM.DOWNTIME_NOT_ACTIVE, "This downtime has already ended");
    if ((await repo.endDowntime(tx, { id: d.id, version: d.version })) !== 1) throw new Error("endDowntime: the locked downtime did not change");
    return { downtime: downtimeView(await repo.downtimeById(tx, d.id)) };
  });
}
