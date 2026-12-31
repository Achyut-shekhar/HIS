// The auth cookies. __Host- cookies must be Secure, Path=/ and have no
// Domain, so a sibling subdomain cannot set or overwrite them. The refresh
// and login-challenge cookies are __Secure- so they can be limited to the
// routes that read them; a second copy planted by a sibling subdomain is
// refused, never guessed between.
export const COOKIE = Object.freeze({
  access: "__Host-his_at",
  refresh: "__Secure-his_rt",
  csrf: "__Host-his_csrf",
  challenge: "__Secure-his_2fa",
});

export const REFRESH_PATH = "/api/v1/auth";
/** The login second step's cookie is sent to /auth/login and /auth/login/verify only. */
export const CHALLENGE_PATH = "/api/v1/auth/login";

const base = { secure: true, sameSite: "strict" };

export function setCsrfCookie(res, token) {
  res.cookie(COOKIE.csrf, token, { ...base, httpOnly: false, path: "/" });
}

// Neither login cookie has Max-Age, so both die when the browser closes (shared
// ward PCs). The access token still expires on its own after ACCESS_TOKEN_TTL_SEC.
export function setSessionCookies(res, { accessToken, refreshToken, csrfToken }) {
  res.cookie(COOKIE.access, accessToken, { ...base, httpOnly: true, path: "/" });
  res.cookie(COOKIE.refresh, refreshToken, { ...base, httpOnly: true, path: REFRESH_PATH });
  setCsrfCookie(res, csrfToken);
}

/** Ends the login in this browser but keeps the CSRF cookie for the next login. */
export function clearAuthCookies(res) {
  res.clearCookie(COOKIE.access, { ...base, httpOnly: true, path: "/" });
  res.clearCookie(COOKIE.refresh, { ...base, httpOnly: true, path: REFRESH_PATH });
}

export function clearSessionCookies(res) {
  clearAuthCookies(res);
  res.clearCookie(COOKIE.csrf, { ...base, httpOnly: false, path: "/" });
}

/**
 * The login second step (D10): the challenge token, httpOnly, for as long
 * as the challenge lives. No session cookie is set until a code is accepted.
 */
export function setChallengeCookie(res, token, maxAgeSec) {
  res.cookie(COOKIE.challenge, token, { ...base, httpOnly: true, path: CHALLENGE_PATH, maxAge: maxAgeSec * 1000 });
}

export function clearChallengeCookie(res) {
  res.clearCookie(COOKIE.challenge, { ...base, httpOnly: true, path: CHALLENGE_PATH });
}
