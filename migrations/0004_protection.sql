-- Keep all three populated tables in place. One indexed stamp per changed
-- segment lets a conditional read skip every inscription (including ink).
CREATE TABLE shore_control (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL CHECK(revision>=0),
  paused INTEGER NOT NULL CHECK(paused IN (0,1))
) STRICT;
INSERT INTO shore_control VALUES(1,0,0);

CREATE TABLE segment_changes (
  segment INTEGER PRIMARY KEY,
  revision INTEGER NOT NULL
) STRICT;

-- Only non-public locations live here. Never store a second copy of a body.
CREATE TABLE protection (
  segment INTEGER NOT NULL CHECK(segment BETWEEN -1000000 AND 1000000),
  slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 191),
  state TEXT NOT NULL CHECK(state IN ('hidden','erased')),
  PRIMARY KEY(segment,slot)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER protection_retain BEFORE DELETE ON protection
WHEN OLD.state='erased'
BEGIN SELECT RAISE(ABORT,'permanent reservation'); END;
CREATE TRIGGER protection_no_replace BEFORE INSERT ON protection
WHEN EXISTS(SELECT 1 FROM protection WHERE segment=NEW.segment AND slot=NEW.slot AND state='erased')
BEGIN SELECT RAISE(ABORT,'permanent reservation'); END;
CREATE TRIGGER protection_no_move BEFORE UPDATE ON protection
WHEN OLD.state='erased' OR OLD.segment<>NEW.segment OR OLD.slot<>NEW.slot
BEGIN SELECT RAISE(ABORT,'permanent reservation'); END;

-- A random bearer receipt is only ever stored as a digest. Reports contain
-- no free-form statement, identity or contact details. The address/reason
-- are sealed, and a keyed address tag groups cases for a moderator.
CREATE TABLE private_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt TEXT NOT NULL UNIQUE,
  sealed TEXT NOT NULL,
  target TEXT NOT NULL,
  created INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','hidden','visible','erased','appealed')),
  decision TEXT NOT NULL DEFAULT '',
  appealed INTEGER NOT NULL DEFAULT 0 CHECK(appealed IN (0,1))
) STRICT;
CREATE INDEX by_case_target ON private_cases(target);
CREATE INDEX by_case_age ON private_cases(created);

CREATE TABLE review_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  segment INTEGER NOT NULL, slot INTEGER NOT NULL,
  code TEXT NOT NULL, created INTEGER NOT NULL
) STRICT;
CREATE INDEX by_flag_age ON review_flags(created);
CREATE TABLE review_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  segment INTEGER, slot INTEGER, action TEXT NOT NULL,
  reason TEXT NOT NULL, created INTEGER NOT NULL
) STRICT;
CREATE INDEX by_audit_age ON review_audit(created);
CREATE TABLE erase_requests (
  segment INTEGER NOT NULL, slot INTEGER NOT NULL,
  proposal TEXT NOT NULL, initiator TEXT NOT NULL,
  reason TEXT NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY(segment,slot)
) STRICT, WITHOUT ROWID;
CREATE INDEX by_request_age ON erase_requests(created);

-- Even a replaced or erased original can never create a writable slot.
-- DELETE stays blocked for every ordinary record. The only exception
-- requires a permanent tombstone committed in the same transaction.

CREATE TRIGGER ribbons_reserve_hidden BEFORE INSERT ON ribbons
WHEN EXISTS(SELECT 1 FROM protection WHERE segment=NEW.segment AND slot=NEW.slot)
BEGIN SELECT RAISE(IGNORE); END;
DROP TRIGGER ribbons_no_delete;
CREATE TRIGGER ribbons_no_delete BEFORE DELETE ON ribbons
WHEN NOT EXISTS(SELECT 1 FROM protection WHERE segment=OLD.segment AND slot=OLD.slot AND state='erased')
BEGIN SELECT RAISE(ABORT,'ribbons is append-only'); END;


CREATE TRIGGER extra_reserve_hidden BEFORE INSERT ON extra
WHEN EXISTS(SELECT 1 FROM protection WHERE segment=NEW.segment AND slot=NEW.slot)
BEGIN SELECT RAISE(IGNORE); END;
DROP TRIGGER extra_no_delete;
CREATE TRIGGER extra_no_delete BEFORE DELETE ON extra
WHEN NOT EXISTS(SELECT 1 FROM protection WHERE segment=OLD.segment AND slot=OLD.slot AND state='erased')
BEGIN SELECT RAISE(ABORT,'extra is append-only'); END;


CREATE TRIGGER handwriting_reserve_hidden BEFORE INSERT ON handwriting
WHEN EXISTS(SELECT 1 FROM protection WHERE segment=NEW.segment AND slot=NEW.slot)
BEGIN SELECT RAISE(IGNORE); END;
DROP TRIGGER handwriting_no_delete;
CREATE TRIGGER handwriting_no_delete BEFORE DELETE ON handwriting
WHEN NOT EXISTS(SELECT 1 FROM protection WHERE segment=OLD.segment AND slot=OLD.slot AND state='erased')
BEGIN SELECT RAISE(ABORT,'handwriting is append-only'); END;

-- SQLite triggers cover every insert, review, restoration and erasure.

CREATE TRIGGER ribbons_stamp_insert AFTER INSERT ON ribbons
BEGIN
  UPDATE shore_control SET revision=revision+1 WHERE id=1;
  INSERT INTO segment_changes(segment,revision)
    VALUES(NEW.segment,(SELECT revision FROM shore_control WHERE id=1))
    ON CONFLICT(segment) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER extra_stamp_insert AFTER INSERT ON extra
BEGIN
  UPDATE shore_control SET revision=revision+1 WHERE id=1;
  INSERT INTO segment_changes(segment,revision)
    VALUES(NEW.segment,(SELECT revision FROM shore_control WHERE id=1))
    ON CONFLICT(segment) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER handwriting_stamp_insert AFTER INSERT ON handwriting
BEGIN
  UPDATE shore_control SET revision=revision+1 WHERE id=1;
  INSERT INTO segment_changes(segment,revision)
    VALUES(NEW.segment,(SELECT revision FROM shore_control WHERE id=1))
    ON CONFLICT(segment) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER protection_stamp_insert AFTER INSERT ON protection
BEGIN
  UPDATE shore_control SET revision=revision+1 WHERE id=1;
  INSERT INTO segment_changes(segment,revision)
    VALUES(NEW.segment,(SELECT revision FROM shore_control WHERE id=1))
    ON CONFLICT(segment) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER protection_stamp_update AFTER UPDATE ON protection
BEGIN
  UPDATE shore_control SET revision=revision+1 WHERE id=1;
  INSERT INTO segment_changes(segment,revision)
    VALUES(NEW.segment,(SELECT revision FROM shore_control WHERE id=1))
    ON CONFLICT(segment) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER protection_stamp_delete AFTER DELETE ON protection
BEGIN
  UPDATE shore_control SET revision=revision+1 WHERE id=1;
  INSERT INTO segment_changes(segment,revision)
    VALUES(OLD.segment,(SELECT revision FROM shore_control WHERE id=1))
    ON CONFLICT(segment) DO UPDATE SET revision=excluded.revision;
END;
