-- Each rule trigger is named after its function (db-guarantees checks it): the three closed-day triggers of
-- 20261216200000_billing_day_close_exceptions were all called billing_closed_day.
ALTER TRIGGER billing_closed_day ON cashier_session RENAME TO billing_closed_day_session;
ALTER TRIGGER billing_closed_day ON receipt RENAME TO billing_closed_day_receipt;
ALTER TRIGGER billing_closed_day ON billing_refund RENAME TO billing_closed_day_refund;
