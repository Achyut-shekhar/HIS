-- Slice 28 (E5): a job run that ran to the end and found something for a person to look at (the nightly Not billed check with a count above 0) ends NEEDS_REVIEW,
-- not FAILED. ALTER TYPE ... ADD VALUE is alone in its migration; the guard that treats it as finished is in the next one.
ALTER TYPE "platform_job_run_status" ADD VALUE 'NEEDS_REVIEW';
