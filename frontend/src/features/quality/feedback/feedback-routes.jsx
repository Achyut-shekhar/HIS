// Quality routes for the feedback reports (slice 35; the feedback builder fills this array and its own folder, ./). Each is a route object with a lazy page behind a
// guard; URLs are FEEDBACK_PATHS: fixed words only. The three report pages are for quality.feedback.read (hospital-wide) and for a head of department
// (quality.complaint.handle, own department): the server narrows what each sees. The slip and the paper form are not routes: they open from the visit page and the stay page.
export const feedbackRoutes = [];
