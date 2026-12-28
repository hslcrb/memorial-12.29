CREATE TABLE ribbons (
  segment INTEGER NOT NULL CHECK (segment BETWEEN -1000000 AND 1000000),
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 95),
  color TEXT NOT NULL CHECK (
    color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'
    AND (slot BETWEEN 32 AND 47 OR color = '#83cdf2')
  ),
  message TEXT NOT NULL CHECK (
    length(message) BETWEEN 1 AND 80 AND length(trim(message)) > 0 AND instr(message, char(0)) = 0
  ),
  PRIMARY KEY (segment, slot)
) STRICT, WITHOUT ROWID;

-- REPLACE can bypass a DELETE trigger when SQLite recursive triggers are off.
-- Ignore duplicate keys before conflict handling. D1 reports zero changed rows.
CREATE TRIGGER ribbons_keep_first
BEFORE INSERT ON ribbons
WHEN EXISTS (SELECT 1 FROM ribbons WHERE segment = NEW.segment AND slot = NEW.slot)
BEGIN
  SELECT RAISE(IGNORE);
END;

CREATE TRIGGER ribbons_no_update
BEFORE UPDATE ON ribbons
BEGIN
  SELECT RAISE(ABORT, 'ribbons are append-only');
END;

CREATE TRIGGER ribbons_no_delete
BEFORE DELETE ON ribbons
BEGIN
  SELECT RAISE(ABORT, 'ribbons are append-only');
END;
