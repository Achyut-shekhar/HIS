// The facilities permissions the screens check (the server checks the same on every request). Raising a request and My maintenance requests need no
// permission: every login linked to a staff record has them (the server answers 403 no_staff_record to one without). Which category or asset kind a holder of
// manage or record may act on is decided by the server: screens read the youCan flags of a request or an asset, never guess from these codes.
export const FACILITIES_PERMISSIONS = Object.freeze({
  requestRead: "facilities.request.read",
  requestManage: "facilities.request.manage",
  requestWork: "facilities.request.work",
  requestSignOff: "facilities.request.sign_off",
  assetRead: "facilities.asset.read",
  assetManage: "facilities.asset.manage",
  maintenanceRecord: "facilities.maintenance.record",
  limitsManage: "facilities.limits.manage",
  // slice 33 (Facilities 3 to 5). Per-unit and ownership rules are decided by the server: screens read the youCan flags of a record and the units a lookup lists.
  cleaningRead: "facilities.cleaning.read",
  cleaningManage: "facilities.cleaning.manage",
  cleaningWork: "facilities.cleaning.work",
  cleaningRequest: "facilities.cleaning.request",
  wasteRecord: "facilities.waste.record",
  wasteRead: "facilities.waste.read",
  wasteHandover: "facilities.waste.handover",
  licenceRead: "facilities.licence.read",
  licenceManage: "facilities.licence.manage",
  complianceWork: "facilities.compliance.work",
});
