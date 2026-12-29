-- The two existing append-only tables stay intact. Their guards below also
-- protect older clients which may still be posting ordinary text.
CREATE TABLE handwriting (
  segment INTEGER NOT NULL CHECK(segment BETWEEN -1000000 AND 1000000),
  slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 191),
  color TEXT NOT NULL CHECK(
    color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'
    AND (slot BETWEEN 32 AND 47 OR color = '#83cdf2')
  ),
  ink TEXT NOT NULL CHECK (
    length(ink) BETWEEN 4 AND 4628 AND substr(ink,1,1) IN ('0','1')
    AND ink NOT GLOB '*[^A-Za-z0-9._-]*'
  ),
  PRIMARY KEY(segment,slot)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER handwriting_reserve BEFORE INSERT ON handwriting
WHEN EXISTS(SELECT 1 FROM ribbons WHERE segment=NEW.segment AND slot=NEW.slot)
  OR EXISTS(SELECT 1 FROM extra WHERE segment=NEW.segment AND slot=NEW.slot)
  OR EXISTS(SELECT 1 FROM handwriting WHERE segment=NEW.segment AND slot=NEW.slot)
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER ribbons_respect_ink BEFORE INSERT ON ribbons
WHEN EXISTS(SELECT 1 FROM handwriting WHERE segment=NEW.segment AND slot=NEW.slot)
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER extra_respect_ink BEFORE INSERT ON extra
WHEN EXISTS(SELECT 1 FROM handwriting WHERE segment=NEW.segment AND slot=NEW.slot)
BEGIN SELECT RAISE(IGNORE); END;
CREATE TRIGGER handwriting_no_delete BEFORE DELETE ON handwriting
BEGIN SELECT RAISE(ABORT,'handwriting is append-only'); END;
CREATE TRIGGER handwriting_no_update BEFORE UPDATE ON handwriting
BEGIN SELECT RAISE(ABORT,'handwriting is append-only'); END;
