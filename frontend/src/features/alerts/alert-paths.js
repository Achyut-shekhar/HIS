// The URLs of the alert screens (slice 34), fixed words and ids (random UUIDs) only.
export const ALERT_PATHS = Object.freeze({
  /** My alerts (the bell opens it): Open, Acknowledged by me, Last 7 days. Any login with a staff record. */
  mine: "/alerts/mine",
  /** All alerts (alerts.read_all). */
  all: "/alerts",
  /** Acknowledgement times (alerts.read_all). */
  ackTimes: "/alerts/ack-times",
  /** Alert times (alerts.read_all to read, alerts.settings.manage to change). */
  settings: "/alerts/settings",
  /** One alert: any login; the server answers 404 to anyone who may not see it. */
  one: (id) => `/alerts/${id}`,
});
