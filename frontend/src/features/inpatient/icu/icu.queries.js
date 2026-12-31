// The ICU tab's and the Devices tab's server state (slice 23). The latest flowsheet window and the devices panel read again every
// WARD_REFRESH_SECONDS, passively (an open chart never keeps an idle session alive); an earlier window does not repeat. Creating POSTs
// carry the attempt's Idempotency-Key. Every write reads the whole inpatient tree again (banner, lists, tabs).
//   GET  /inpatient/admissions/:id/icu?to=            GET  /inpatient/admissions/:id/devices
//   POST /inpatient/admissions/:id/icu-entries (IK)   POST /inpatient/admissions/:id/devices (IK)
//   POST /inpatient/icu-entries/:id/entered-in-error  POST /inpatient/devices/:id/remove
//   POST /inpatient/devices/:id/entered-in-error
// The ICU board (GET /inpatient/icu/board?unitId=) reads again every ICU_BOARD_REFRESH_SECONDS, passively. The device days report
// (GET /inpatient/device-days?month=&scope=&unitId=) is read when opened; its CSV (GET /inpatient/device-days/csv?...) is fetched as text
// when the user asks, and handed to the browser as a file.
import { keepPreviousData, useMutation, useQuery, useQueryClient, skipToken } from "@tanstack/react-query";
import { ICU_BOARD_REFRESH_SECONDS } from "@his/shared/contracts/icu";
import { api } from "../../../shared/api.js";
import { needsAttemptKey } from "../../../shared/attempt-key.js";
import { WARD_POLL_MS } from "../chart/chart.queries.js";
import { inpatientKeys } from "../inpatient.keys.js";
import { usePolledRead } from "../inpatient.queries.js";
import { icuKeys } from "./icu.keys.js";

const enc = encodeURIComponent;
export const BOARD_POLL_MS = ICU_BOARD_REFRESH_SECONDS * 1000;
const at = (admissionId) => `/inpatient/admissions/${enc(admissionId)}`;
const post = (path, body, extra = {}) => api(path, { method: "POST", body, ...extra });
const afterWrite = (queryClient) => queryClient.invalidateQueries({ queryKey: inpatientKeys.all });

/** One 24-hour flowsheet window. `to` null: ending now (it repeats); an instant: an earlier window (it does not). */
export function useIcuFlowsheet(admissionId, to = null, { enabled = true } = {}) {
  const path = `${at(admissionId)}/icu${to ? `?to=${enc(to)}` : ""}`;
  const queryClient = useQueryClient();
  const key = icuKeys.flowsheet(admissionId, to);
  const live = to === null;
  return useQuery({
    queryKey: key,
    queryFn: enabled ? ({ signal }) => api(path, { signal, passive: live && (queryClient.getQueryState(key)?.dataUpdateCount ?? 0) > 0 }) : skipToken,
    refetchInterval: enabled && live ? WARD_POLL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    staleTime: live ? 0 : 60_000,
    placeholderData: live ? undefined : keepPreviousData, // an earlier window moves with its neighbour: show the last one until the next arrives
  });
}

/** GET .../devices -> { admissionId, devices, youCan, unit }. */
export function useDevices(admissionId) {
  return usePolledRead(icuKeys.devices(admissionId), (extra) => api(`${at(admissionId)}/devices`, extra), WARD_POLL_MS);
}

function useCreate(admissionId, segment) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...icuKeys.all, admissionId, `record-${segment}`],
    mutationFn: ({ body, idempotencyKey }) => {
      needsAttemptKey(idempotencyKey);
      return post(`${at(admissionId)}/${segment}`, body, { idempotencyKey });
    },
    onSuccess: () => afterWrite(queryClient),
  });
}

/** POST .../icu-entries (IK): mutate({ body, idempotencyKey }) -> 201 { entry }. */
export const useRecordIcuEntry = (admissionId) => useCreate(admissionId, "icu-entries");
/** POST .../devices (IK): mutate({ body, idempotencyKey }) -> 201 { device }. */
export const useRecordDevice = (admissionId) => useCreate(admissionId, "devices");

function useChange(id, path, name) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...icuKeys.all, name, id],
    mutationFn: (body) => post(path, body),
    onSettled: () => afterWrite(queryClient), // read again on any outcome: a stale version shows the current row
  });
}

/** POST /inpatient/icu-entries/:id/entered-in-error: mutate({ version, reason }). */
export const useIcuEntryInError = (id) => useChange(id, `/inpatient/icu-entries/${enc(id)}/entered-in-error`, "entry-in-error");
/** POST /inpatient/devices/:id/remove: mutate({ version, removedAt, reason, reasonNote }). */
export const useRemoveDevice = (id) => useChange(id, `/inpatient/devices/${enc(id)}/remove`, "remove-device");
/** POST /inpatient/devices/:id/entered-in-error: mutate({ version, reason }). */
export const useDeviceInError = (id) => useChange(id, `/inpatient/devices/${enc(id)}/entered-in-error`, "device-in-error");

/** GET /inpatient/icu/board?unitId= -> { units, unit, asOf, refreshSeconds, beds }. */
export function useIcuBoard(unitId = null) {
  const path = `/inpatient/icu/board${unitId ? `?unitId=${enc(unitId)}` : ""}`;
  return usePolledRead(icuKeys.board(unitId), (extra) => api(path, extra), BOARD_POLL_MS);
}

const deviceDaysQuery = ({ month, scope, unitId }) => {
  const q = new URLSearchParams({ month, scope });
  if (unitId) q.set("unitId", unitId);
  return q.toString();
};

/** GET /inpatient/device-days?month=&scope=&unitId=. `month` YYYY-MM; not asked while it is not a month. */
export function useDeviceDays({ month, scope, unitId = null }, { enabled = true } = {}) {
  return useQuery({
    queryKey: icuKeys.deviceDays(month, scope, unitId),
    queryFn: enabled ? ({ signal }) => api(`/inpatient/device-days?${deviceDaysQuery({ month, scope, unitId })}`, { signal }) : skipToken,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** GET /inpatient/device-days/csv?...: mutate({ month, scope, unitId }) -> the CSV text. */
export function useDeviceDaysCsv() {
  return useMutation({
    mutationFn: ({ month, scope, unitId = null }) => api(`/inpatient/device-days/csv?${deviceDaysQuery({ month, scope, unitId })}`, { as: "text" }),
  });
}
