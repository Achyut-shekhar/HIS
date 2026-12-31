// The wristband label (Admission 5), as printed and as previewed on screen, from the band the server answered
// (POST /inpatient/admissions/:id/wristband-prints -> band): patient name (or "Unknown male, about 40"), UHID, IP
// number, age and sex, date of birth if known, admission date and an ALLERGY marker, with the UHID as a Code 128
// barcode. A reprint is marked "REPRINT" so two labels are never mistaken for each other.
import { formatUhid } from "@his/shared/uhid";
import { Barcode } from "../../../shared/barcode/Barcode.jsx";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";
import "./band.css";

const SEX_WORDS = Object.freeze({ FEMALE: "Female", MALE: "Male", OTHER: "Other", UNKNOWN: "Unknown" });

export function WristbandSlip({ band, reprint = false }) {
  return (
    <article className="his-slip his-band" aria-label="Wristband">
      <p className="his-slip-org">
        {SLIP_ORG}
        {reprint ? " - REPRINT" : ""}
      </p>
      <p className="his-band-name">{band.patientName}</p>
      <div className="his-band-line">
        <span>
          UHID <span className="his-mono">{formatUhid(band.uhid)}</span>
        </span>
        <span>
          IP no. <span className="his-mono">{band.admissionNo}</span>
        </span>
      </div>
      <div className="his-band-line">
        <span>
          {[band.ageText, SEX_WORDS[band.sex]].filter(Boolean).join(", ")}
        </span>
        {band.birthDate && <span>Born {formatDay(band.birthDate)}</span>}
        <span>Admitted {formatDay(band.admittedOn)}</span>
        {band.hasAllergy && <span className="his-band-allergy">ALLERGY</span>}
      </div>
      <Barcode value={band.uhid} label="Barcode of the UHID" heightMm={10} />
    </article>
  );
}
