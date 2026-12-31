// A tariff key is (price list, service, doctor or none): one price per key on
// any day (the exclusion constraint tariff_no_overlap). "No doctor" is its own
// key, distinct from every doctor, as the constraint's nil-uuid coalesce makes it.

/** The nil uuid the exclusion constraint uses for "no doctor"; never a real staff id (CHECK tariff_doctor_not_nil). */
export const NO_DOCTOR = "00000000-0000-0000-0000-000000000000";

/** A string naming one key, for Maps and Sets: keyOf(listId, serviceId, doctorId | null). Ids are compared lower-case. */
export function keyOf(priceListId, serviceId, doctorId = null) {
  return `${String(priceListId).toLowerCase()}|${String(serviceId).toLowerCase()}|${doctorId === null || doctorId === undefined ? "-" : String(doctorId).toLowerCase()}`;
}

/**
 * The three uuid[] arrays a key query unnests: lists, services and doctors
 * (NO_DOCTOR for none), deduplicated, from [{ priceListId, serviceId, doctorId }].
 */
export function keyArrays(keys) {
  const seen = new Set();
  const lists = [];
  const services = [];
  const doctors = [];
  for (const k of keys) {
    const name = keyOf(k.priceListId, k.serviceId, k.doctorId);
    if (seen.has(name)) continue;
    seen.add(name);
    lists.push(k.priceListId);
    services.push(k.serviceId);
    doctors.push(k.doctorId ?? NO_DOCTOR);
  }
  return { lists, services, doctors };
}
