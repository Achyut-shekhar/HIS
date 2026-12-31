// The only two calls the patient page makes (slice 35, E3/E7): POST /papi/v1/feedback/open and /submit. The token goes in the body only, never in a URL, a header
// or storage. No cookie is sent or read (credentials: "omit").
const BASE = "/papi/v1/feedback";

/** The problem code of an RFC 9457 answer, or null. */
const codeOf = async (res) => {
  try {
    const body = await res.json();
    return typeof body?.code === "string" ? body.code : null;
  } catch {
    return null;
  }
};

/** Resolves { ok: true, status, data } or { ok: false, status, code }; a network failure resolves { ok: false, status: 0, code: "network" }. */
async function post(path, body) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  } catch {
    return { ok: false, status: 0, code: "network" };
  }
  if (res.ok) {
    try {
      return { ok: true, status: res.status, data: await res.json() };
    } catch {
      return { ok: false, status: res.status, code: "bad_answer" };
    }
  }
  return { ok: false, status: res.status, code: await codeOf(res) };
}

export const openLink = (token) => post("/open", { token });
export const submitAnswers = (token, answers) => post("/submit", { token, answers });
