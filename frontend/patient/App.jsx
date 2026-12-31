import { useEffect, useRef, useState } from "react";
import { FEEDBACK_LIMITS, FEEDBACK_QUESTION_LABELS, OVERALL_LABELS, answersFor, answersProblem } from "@his/shared/contracts/feedback";
import { submitRequest } from "@his/shared/contracts/patient-feedback";
import { openLink, submitAnswers } from "./api.js";
import { takeTokenFromAddress } from "./token.js";
import { SCORE_NAME, TEXT } from "./words.js";

const longDate = (iso) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return String(iso);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
};

function Shell({ children }) {
  return (
    <main className="pf-shell">
      <div className="pf-card">{children}</div>
    </main>
  );
}

function Message({ title, help }) {
  return (
    <Shell>
      <h1 className="pf-title" role="status">
        {title}
      </h1>
      {help ? <p className="pf-help">{help}</p> : null}
    </Shell>
  );
}

function ScoreButtons({ value, onChange, labelled, legend }) {
  return (
    <fieldset className="pf-fieldset">
      <legend className={labelled ? "pf-legend" : "pf-legend pf-legend-small"}>{legend}</legend>
      <div className={labelled ? "pf-scores pf-scores-big" : "pf-scores"} role="radiogroup" aria-label={legend}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={labelled ? `${n}, ${OVERALL_LABELS[n]}` : `${legend}: ${SCORE_NAME(n)}`}
            className={value === n ? "pf-score pf-score-on" : "pf-score"}
            onClick={() => onChange(value === n && !labelled ? null : n)}
          >
            <span className="pf-score-num">{n}</span>
            {labelled ? <span className="pf-score-word">{OVERALL_LABELS[n]}</span> : null}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Form({ link, token, onDone, onState }) {
  const [overall, setOverall] = useState(null);
  const [aspects, setAspects] = useState({});
  const [comment, setComment] = useState("");
  const [complaint, setComplaint] = useState(false);
  const [complaintText, setComplaintText] = useState("");
  const [wantsContact, setWantsContact] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function send(e) {
    e.preventDefault();
    if (busy) return;
    if (overall === null) return setError(TEXT.overallNeeded);
    const rated = {};
    for (const a of link.aspects) if (aspects[a.key]) rated[a.key] = aspects[a.key];
    const answers = {
      overall,
      aspects: rated,
      comment: comment.trim() === "" ? null : comment.trim(),
      wantsContact,
      complaint,
      complaintText: complaint ? complaintText.trim() : null,
    };
    const shape = answersFor(link.kind).safeParse(answers);
    if (!shape.success || answersProblem(link.kind, answers) !== null) {
      return setError(complaint ? TEXT.complaintShort : TEXT.problem);
    }
    if (!submitRequest.safeParse({ token, answers }).success) return setError(TEXT.problem);
    setError(null);
    setBusy(true);
    const res = await submitAnswers(token, answers);
    setBusy(false);
    if (res.ok) return onDone(res.data?.complaintNumber ?? null);
    if (res.code === "feedback_already_answered") return onState("used");
    if (res.code === "feedback_link_expired") return onState("expired");
    if (res.code === "feedback_link_not_found") return onState("notValid");
    if (res.status === 429) return setError(TEXT.tooMany);
    if (res.code === "network") return setError(TEXT.noConnection);
    setError(res.status === 422 && complaint ? TEXT.complaintShort : TEXT.problem);
  }

  return (
    <Shell>
      <h1 className="pf-title">{FEEDBACK_QUESTION_LABELS[link.kind]}</h1>
      <p className="pf-meta">
        {link.departmentName} - {TEXT.visitDate} {longDate(link.serviceDate)}
      </p>
      <p className="pf-meta">
        {TEXT.validUntil} {longDate(link.expiresOn)}. {TEXT.noName}
      </p>
      <form onSubmit={send} noValidate>
        <ScoreButtons value={overall} onChange={setOverall} labelled legend={TEXT.overallHeading} />
        <h2 className="pf-sub">{TEXT.aspectsHeading}</h2>
        {link.aspects.map((a) => (
          <ScoreButtons key={a.key} legend={a.label} value={aspects[a.key] ?? null} onChange={(v) => setAspects((s) => ({ ...s, [a.key]: v }))} />
        ))}
        <label className="pf-label" htmlFor="pf-comment">
          {TEXT.commentLabel}
        </label>
        <textarea id="pf-comment" className="pf-text" rows={4} maxLength={FEEDBACK_LIMITS.commentMax} value={comment} onChange={(e) => setComment(e.target.value)} />
        <label className="pf-check">
          <input type="checkbox" checked={complaint} onChange={(e) => setComplaint(e.target.checked)} />
          <span>{TEXT.complaintBox}</span>
        </label>
        {complaint ? (
          <>
            <label className="pf-label" htmlFor="pf-complaint">
              {TEXT.complaintLabel}
            </label>
            <textarea id="pf-complaint" className="pf-text" rows={5} maxLength={FEEDBACK_LIMITS.complaintTextMax} value={complaintText} onChange={(e) => setComplaintText(e.target.value)} />
          </>
        ) : null}
        <fieldset className="pf-fieldset">
          <legend className="pf-legend pf-legend-small">{TEXT.contactHeading}</legend>
          <div className="pf-yesno">
            <label className="pf-check">
              <input type="radio" name="contact" checked={wantsContact === true} onChange={() => setWantsContact(true)} />
              <span>{TEXT.contactYes}</span>
            </label>
            <label className="pf-check">
              <input type="radio" name="contact" checked={wantsContact === false} onChange={() => setWantsContact(false)} />
              <span>{TEXT.contactNo}</span>
            </label>
          </div>
          <p className="pf-help">{TEXT.contactHelp}</p>
        </fieldset>
        {error ? (
          <p className="pf-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="pf-send" disabled={busy}>
          {busy ? TEXT.sending : TEXT.send}
        </button>
      </form>
    </Shell>
  );
}

/** The patient feedback page. The token lives only in this component's memory. */
export function App() {
  const tokenRef = useRef(null);
  const started = useRef(false);
  const [view, setView] = useState({ name: "loading" });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // First thing, before any call: the token leaves the address bar and the history entry.
    const token = takeTokenFromAddress();
    if (token === null) return setView({ name: "notValid" });
    tokenRef.current = token;
    openLink(token).then((res) => {
      if (!res.ok) {
        if (res.status === 404 || res.code === "feedback_link_not_found") return setView({ name: "notValid" });
        if (res.status === 429) return setView({ name: "problem", text: TEXT.tooMany });
        return setView({ name: "problem", text: res.code === "network" ? TEXT.noConnection : TEXT.problem });
      }
      const link = res.data;
      if (link.state === "ANSWERED") return setView({ name: "used" });
      if (link.state === "EXPIRED") return setView({ name: "expired" });
      setView({ name: "form", link });
    });
  }, []);

  const finish = (name) => {
    tokenRef.current = null;
    setView({ name });
  };

  switch (view.name) {
    case "form":
      return (
        <Form
          link={view.link}
          token={tokenRef.current}
          onState={finish}
          onDone={(number) => {
            tokenRef.current = null;
            setView({ name: "thanks", number });
          }}
        />
      );
    case "thanks":
      return (
        <Shell>
          <h1 className="pf-title" role="status">
            {TEXT.thanks}
          </h1>
          {view.number ? (
            <>
              <p className="pf-help">{TEXT.thanksComplaint}</p>
              <p className="pf-number">{view.number}</p>
              <p className="pf-help">{TEXT.thanksComplaintKeep}</p>
            </>
          ) : null}
        </Shell>
      );
    case "used":
      return <Message title={TEXT.used} />;
    case "expired":
      return <Message title={TEXT.expired} help={TEXT.expiredHelp} />;
    case "notValid":
      return <Message title={TEXT.notValid} help={TEXT.notValidHelp} />;
    case "problem":
      return <Message title={view.text} />;
    default:
      return (
        <Shell>
          <p className="pf-help" role="status">
            {TEXT.loading}
          </p>
        </Shell>
      );
  }
}
