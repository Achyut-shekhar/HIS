// Who sees and acts on licences and statutory duties (spec E1, E4, E5, E7). The caller is the one internal/facilities-common.js loadCaller makes; a grant is { all, units: Set }. Every one of
// these permissions is held hospital-wide (a unit-only grant gives nothing here: the most robust reading).
//   read    facilities.licence.read, or facilities.licence.manage
//   manage  facilities.licence.manage: adds and edits, names owners, surrenders, makes duties inactive, and acts on any licence or duty
//   act     the manager, or the OWNER of the licence or duty holding facilities.compliance.work: starts and closes a renewal, records a term, records a duty done
import { holdsAll } from "../../internal/requests-scope.js";

export const LICENCE_READ = "facilities.licence.read";
export const LICENCE_MANAGE = "facilities.licence.manage";
export const COMPLIANCE_WORK = "facilities.compliance.work";

export const mayManage = (caller) => holdsAll(caller, LICENCE_MANAGE);
export const mayRead = (caller) => holdsAll(caller, LICENCE_READ) || mayManage(caller);
export const mayWork = (caller) => holdsAll(caller, COMPLIANCE_WORK);
/** Whether the caller is the named owner and holds the owner's permission. */
export const isOwnerWorking = (caller, ownerId) => mayWork(caller) && caller.staffId !== null && ownerId !== null && ownerId === caller.staffId;
/** Whether the caller may act on a licence or duty of this owner (a renewal, a term, a record done). */
export const mayAct = (caller, ownerId) => mayManage(caller) || isOwnerWorking(caller, ownerId);
/** Whether the caller may open one licence or duty (the owner with the work permission may, without the read permission). */
export const maySee = (caller, ownerId) => mayRead(caller) || isOwnerWorking(caller, ownerId);
