// The admission requests the demo OPD seed raises for the inpatient wards (slice 16). The OPD seed (seedDemoAdmissionRequests) makes them through
// the real outcome service; the inpatient seed finds them again by note. Kept here so opd (which depends on inpatient) holds no copy.
/** The requests: ward type asked for, urgency, the consultant (employee number) and department, and the note that tells them apart. */
export const DEMO_ADMISSION_REQUESTS = Object.freeze(
  [
    { key: "N1", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "A97.0", note: "Dengue with a falling platelet count; observation and fluids" },
    { key: "N2", wardType: "SEMI_PRIVATE", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "J18.9", note: "Pneumonia on oral antibiotics, not improving" },
    { key: "N3", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Chest infection with a high fever; IV antibiotics" },
    { key: "N4", wardType: "PRIVATE", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "J18.9", note: "Planned admission for investigation of weight loss" },
    { key: "N5", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Fever and cough, insured by a panel" },
    { key: "N6", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "J18.9", note: "Breathlessness on exertion, for monitoring" },
    { key: "N7", wardType: "GENERAL", urgency: "URGENT", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Low oxygen saturation at rest; panel patient" },
    { key: "N9", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1013", department: "ORTHOPAEDICS", code: null, text: "Fracture of the thigh bone, planned fixation", note: "Planned fixation after a fall" },
    { key: "N10", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Admission advised; the family later decided on treatment elsewhere" },
  ].map((r) => Object.freeze(r)),
);

/** The requests of the planned-discharge cases DC-A to DC-F (slice 24): made by the same OPD seed, found again by note. */
export const DEMO_DISCHARGE_REQUESTS = Object.freeze(
  [
    { key: "DC-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Pneumonia treated and recovering; discharge being planned" },
    { key: "DC-B", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "A09.9", note: "Gastroenteritis with dehydration, recovered" },
    { key: "DC-C", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1013", department: "ORTHOPAEDICS", code: null, text: "Fracture of the forearm, set under anaesthesia", note: "Forearm fracture, cast applied, went home yesterday" },
    { key: "DC-D", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Chest infection, discharge advised with tests still pending" },
    { key: "DC-E", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Fever and cough, insured by a panel, discharge advised" },
    { key: "DC-F", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1013", department: "ORTHOPAEDICS", code: null, text: "Fracture of the ankle, fixed with a cast", note: "Ankle fracture, cash patient with a deposit left over" },
  ].map((r) => Object.freeze(r)),
);

/** The requests of the stay-end cases SE-A to SE-G (slice 25): made by the same OPD seed, found again by note. SE-D comes from an emergency case marked MLC (emergency/seed/demo-mlc-admission.js). */
export const DEMO_STAY_END_REQUESTS = Object.freeze(
  [
    { key: "SE-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Pneumonia on antibiotics; the family is asking to take him home" },
    { key: "SE-B", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Fever with a cough, the family is unsure about continuing treatment" },
    { key: "SE-C", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Severe pneumonia in an elderly patient with kidney disease" },
    { key: "SE-E", wardType: "GENERAL", urgency: "URGENT", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Chest pain with breathlessness, needs a cardiac centre" },
    { key: "SE-F", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Fever and body ache under observation, restless in the ward" },
    { key: "SE-G1", wardType: "GENERAL", urgency: "URGENT", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Advanced liver disease with bleeding, very unwell" },
    { key: "SE-G2", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Loose motions and vomiting; the family decided to leave early" },
  ].map((r) => Object.freeze(r)),
);

/** The requests of the medical records cases MR-A to MR-G (slice 26): made by the same OPD seed, found again by note. MR-D comes from an emergency case marked MLC (emergency/seed/demo-mlc-admission.js). */
export const DEMO_RECORD_REQUESTS = Object.freeze(
  [
    { key: "MR-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Pneumonia with a fever for five days; admitted for antibiotics and oxygen" },
    { key: "MR-B", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "A09.9", note: "Vomiting and loose motions with dehydration; fluids advised" },
    { key: "MR-C", wardType: "GENERAL", urgency: "URGENT", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Breathlessness and a falling blood pressure in an elderly patient with diabetes" },
    { key: "MR-E", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "J18.9", note: "Productive cough with fever; the family wants to continue treatment at home" },
    { key: "MR-F", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "A97.0", note: "Dengue fever with a low platelet count; the family decided to leave against advice" },
    { key: "MR-G", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "A09.9", note: "Gastroenteritis; the family asked to take the patient home early" },
  ].map((r) => Object.freeze(r)),
);

/** The requests of the billing and insurance cases PK-A, PK-B, INS-A to INS-G and PAY-A (slice 27): made by the same OPD seed, found again by note. */
export const DEMO_INSURANCE_REQUESTS = Object.freeze(
  [
    { key: "PK-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: null, text: "Inguinal hernia, repair planned as a package", note: "Inguinal hernia with a planned repair; the family chose the package for a cash patient" },
    { key: "PK-B", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1013", department: "ORTHOPAEDICS", code: null, text: "Fracture of the thigh bone under the state scheme", note: "Fracture of the thigh bone after a fall; the state scheme package is wanted" },
    { key: "INS-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Pneumonia with a fever; cashless admission through a TPA, the pre-authorisation went this morning" },
    { key: "INS-B", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Chest infection, cashless with an insurer; the insurer has a question about the history" },
    { key: "INS-C", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Pneumonia, cashless through a TPA; approved but the treatment now costs more than approved" },
    { key: "INS-D", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Pneumonia, cashless with an insurer; final bill made and the final approval received" },
    { key: "INS-E", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Cashless stay with an insurer that has ended; the claim is not yet sent" },
    { key: "INS-F", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Cashless stay with an insurer that ended long ago; the claim waits for payment" },
    { key: "INS-G", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Cashless stay through a TPA that has ended; part of the claim was paid and the rest was short-paid" },
    { key: "PAY-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Admitted as a cash patient with a fever; the family later found a health policy" },
  ].map((r) => Object.freeze(r)),
);

/** The requests of the billing controls cases CN-A to CN-D, IB-A and NB-A (slice 28): made by the same OPD seed, found again by note. */
export const DEMO_CONTROL_REQUESTS = Object.freeze(
  [
    { key: "CN-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Chest infection in a retired teacher; the family asked the hospital to reduce the bill" },
    { key: "CN-B", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Long illness with a heavy bill; the family is asking for a large reduction" },
    { key: "CN-C", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "A09.9", note: "Dehydration, ready to go home; a reduction was agreed after the final bill was made" },
    { key: "CN-D", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Cashless stay with an insurer; the family cannot pay their part of the final bill in full" },
    { key: "IB-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1012", department: "MEDICINE", code: "A97.0", note: "Dengue with a low platelet count; a long stay, now on its seventh day" },
    { key: "NB-A", wardType: "GENERAL", urgency: "ROUTINE", consultant: "EMP-1003", department: "MEDICINE", code: "J18.9", note: "Fever with a cough; tests were done and one charge was taken back" },
  ].map((r) => Object.freeze(r)),
);
