-- Safety rules the database enforces on every journal line, even if app code has a bug:
-- amounts are never negative, and each line is either a debit or a credit (not both, not neither).
ALTER TABLE "journal_lines"
  ADD CONSTRAINT "journal_lines_amounts_not_negative" CHECK ("debit" >= 0 AND "credit" >= 0),
  ADD CONSTRAINT "journal_lines_one_side_only" CHECK (("debit" > 0) <> ("credit" > 0));

-- Every entry must have a positive number.
ALTER TABLE "journal_entries"
  ADD CONSTRAINT "journal_entries_number_positive" CHECK ("number" > 0);
