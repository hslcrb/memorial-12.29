-- Additive migration. The original rows, triggers and slot bounds remain in place.
CREATE TABLE extra (
  segment INTEGER NOT NULL CHECK (segment BETWEEN -1000000 AND 1000000),
  slot INTEGER NOT NULL CHECK (slot BETWEEN 96 AND 191),
  color TEXT NOT NULL CHECK (color = '#83cdf2'),
  message TEXT NOT NULL CHECK (
    length(message) BETWEEN 1 AND 80 AND length(trim(message)) > 0 AND instr(message, char(0)) = 0
  ),
  PRIMARY KEY (segment, slot)
) STRICT, WITHOUT ROWID;

-- REPLACE can bypass a DELETE trigger when SQLite recursive triggers are off.
-- Ignore duplicate keys before conflict handling. D1 reports zero changed rows.
CREATE TRIGGER extra_keep_first
BEFORE INSERT ON extra
WHEN EXISTS (SELECT 1 FROM extra WHERE segment = NEW.segment AND slot = NEW.slot)
BEGIN
  SELECT RAISE(IGNORE);
END;

CREATE TRIGGER extra_no_update
BEFORE UPDATE ON extra
BEGIN
  SELECT RAISE(ABORT, 'extra are append-only');
END;

CREATE TRIGGER extra_no_delete
BEFORE DELETE ON extra
BEGIN
  SELECT RAISE(ABORT, 'extra are append-only');
END;
