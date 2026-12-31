// What each report says, as plain tables (slice 35): the screen and the printout draw the same sections, so they cannot disagree. Pure: the answers of the
// shared schemas in, { heading, note, head, rows, foot } out. An average is one decimal, a share a percentage, a doctor with fewer than 5 answers says so.
import { DOCTOR_MIN_ANSWERS, FEWER_THAN_MIN_TEXT, FEEDBACK_CHANNEL_LABELS, FEEDBACK_SOURCE_LABELS, OVERALL_LABELS } from "@his/shared/feedback-rules";
import { formatDay } from "../../../../shared/when.js";

export const avg = (n) => (n === null || n === undefined ? "No answers" : n.toFixed(1));
export const pct = (n) => (n === null || n === undefined ? "No answers" : `${n}%`);
const rate = (n) => (n === null || n === undefined ? "No slips printed" : `${n}%`);
const num = (n) => (n === null || n === undefined ? "None yet" : n.toFixed(1));

export const rangeText = (data) => `${formatDay(data.from)} to ${formatDay(data.to)}`;

const STATS_HEAD = ["Answers", "Average (1 to 5)", "Scored 4 or 5", "Scored 1 or 2"];
const statsCells = (s) => [s.count, avg(s.average), pct(s.shareHigh), pct(s.shareLow)];

/** Sections of POST /quality/feedback/scores: the whole hospital (or the head's department), then each department with its questions and doctors. */
export function scoresSections(data) {
  const sections = [
    {
      heading: "All answers",
      note: `Overall score of each answered feedback form received from ${rangeText(data)}.`,
      head: [...STATS_HEAD, "Slips printed", "Slips answered", "Response rate"],
      rows: [[...statsCells(data.totals), data.totals.slipsMade, data.totals.slipsAnswered, rate(data.totals.responseRatePercent)]],
    },
  ];
  for (const d of data.departments) {
    sections.push({
      heading: d.departmentName,
      head: [...STATS_HEAD, "Patient page", "Paper form", "Slips printed", "Slips answered", "Response rate"],
      rows: [[...statsCells(d.stats), d.online, d.paper, d.slipsMade, d.slipsAnswered, rate(d.responseRatePercent)]],
    });
    if (d.aspects.length > 0) {
      sections.push({ heading: `${d.departmentName}: by question`, head: ["Question", "Answers", "Average (1 to 5)"], rows: d.aspects.map((a) => [a.label, a.count, avg(a.average)]) });
    }
    if (d.doctors.length > 0) {
      sections.push({
        heading: `${d.departmentName}: by doctor`,
        note: `A doctor's score is shown from ${DOCTOR_MIN_ANSWERS} answers.`,
        head: ["Doctor", ...STATS_HEAD],
        rows: d.doctors.map((x) => (x.enough && x.stats ? [x.fullName, ...statsCells(x.stats)] : [x.fullName, x.count, FEWER_THAN_MIN_TEXT, "", ""])),
      });
    }
  }
  return sections;
}

/** The single section of POST /quality/feedback/comments (every page loaded so far). No patient, no doctor, no visit. */
export function commentsSections(rows, from, to) {
  return [
    {
      heading: "Comments",
      note: `Comments left on feedback forms received from ${formatDay(from)} to ${formatDay(to)}, newest first. They carry no patient name.`,
      head: ["Received", "Department", "Score", "About", "How", "Comment"],
      rows: rows.map((r) => [formatDay(r.receivedOn), r.departmentName, `${r.overall}, ${OVERALL_LABELS[r.overall] ?? ""}`, FEEDBACK_SOURCE_LABELS[r.kind] ?? "", FEEDBACK_CHANNEL_LABELS[r.channel] ?? "", r.comment]),
    },
  ];
}

/** The section of POST /quality/feedback/complaints-report. */
export function complaintTimesSections(data) {
  const cells = (x) => [x.received, x.open, x.overdue, x.repliedOnTime, num(x.medianDaysToReply)];
  return [
    {
      heading: "Complaint times",
      note: `Complaints received from ${rangeText(data)}. Open and overdue are as of today. A reply is on time when it was given on or before the due date.`,
      head: ["Department", "Received", "Open", "Overdue", "Replied on time", "Median days to reply"],
      rows: data.departments.map((d) => [d.departmentName, ...cells(d)]),
      foot: [["All", ...cells(data.totals)]],
    },
  ];
}
