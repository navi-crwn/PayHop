// Package db is PayHop's own SQLite: the HOP ID accounts that signed in here,
// their sessions, the payment methods and bills they chose to save (encrypted),
// and the account events already handled. What a guest types never comes here.
package db

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"os"
	"time"

	_ "modernc.org/sqlite"
)

var ErrNotFound = errors.New("not found")

const (
	StatusActive    = "active"
	StatusSuspended = "suspended"
)

type User struct {
	ID        int64
	Sub       string // the hub's account id (HOP ID)
	Email     string
	Name      string
	Status    string
	CreatedAt int64
	SeenAt    int64
}

type DB struct{ sql *sql.DB }

const schema = `
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY,
  sub        TEXT NOT NULL UNIQUE,
  email      TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  seen_at    INTEGER NOT NULL,
  status_at  INTEGER NOT NULL DEFAULT 0, -- when the hub decided the status above (its clock)
  profile_at INTEGER NOT NULL DEFAULT 0  -- and when it sent the name and e-mail
);
CREATE TABLE IF NOT EXISTS sessions (
  hash       TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  verified_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS methods (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  format     TEXT NOT NULL,
  data       BLOB NOT NULL,
  consent_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  request    TEXT NOT NULL DEFAULT '' -- which save made this row (see AddMethod)
);
CREATE INDEX IF NOT EXISTS methods_user ON methods(user_id);
CREATE TABLE IF NOT EXISTS bills (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data       BLOB NOT NULL,
  created_at INTEGER NOT NULL,
  request    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS bills_user ON bills(user_id, id);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
`

// keepPrivate makes the database file for its owner only, and takes the rights of everybody else off one that an earlier
// version made: names, e-mail addresses and sessions are in it. SQLite gives the -wal and -shm files the same rights.
// A group keeps what it has, a backup may read the file that way.
func keepPrivate(path string) error {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return err
	}
	f.Close()
	for _, p := range []string{path, path + "-wal", path + "-shm"} {
		if st, err := os.Stat(p); err == nil && st.Mode().Perm()&0o007 != 0 {
			if err := os.Chmod(p, st.Mode().Perm()&^0o007); err != nil {
				log.Printf("database: other accounts on this computer can read %s: %v", p, err)
			}
		}
	}
	return nil
}

// Open opens (and creates) the database. ":memory:" works for tests.
func Open(path string) (*DB, error) {
	dsn := "file:" + path + "?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
	if path != ":memory:" {
		if err := keepPrivate(path); err != nil {
			return nil, err
		}
	}
	s, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	if path == ":memory:" {
		s.SetMaxOpenConns(1) // one connection, or each one gets its own empty database
	}
	if _, err := s.Exec(schema); err != nil {
		s.Close()
		return nil, fmt.Errorf("schema: %w", err)
	}
	// Columns a database made by an earlier version does not have yet. Every one has a default, so an earlier version
	// can still open and write this database after a rollback.
	//   verified_at            0: never verified, so the first visit re-checks the session
	//   status_at, profile_at  0: the time is not known, so the next event or ticket counts as newer
	//   request                '': a save without a name, never the same as another one
	const integer, text = "INTEGER NOT NULL DEFAULT 0", "TEXT NOT NULL DEFAULT ''"
	for _, c := range [][3]string{{"sessions", "verified_at", integer}, {"users", "status_at", integer}, {"users", "profile_at", integer},
		{"methods", "request", text}, {"bills", "request", text}} {
		var has int
		if err := s.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name = ?`, c[0], c[1]).Scan(&has); err != nil {
			s.Close()
			return nil, fmt.Errorf("migrate: %w", err)
		}
		if has == 0 {
			if _, err := s.Exec(`ALTER TABLE ` + c[0] + ` ADD COLUMN ` + c[1] + ` ` + c[2]); err != nil {
				s.Close()
				return nil, fmt.Errorf("migrate: %w", err)
			}
		}
	}
	for _, t := range []string{"methods", "bills"} { // after the columns: an older database gets them just above
		if _, err := s.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS ` + t + `_request ON ` + t + `(user_id, request) WHERE request <> ''`); err != nil {
			s.Close()
			return nil, fmt.Errorf("migrate: %w", err)
		}
	}
	return &DB{sql: s}, nil
}

func (d *DB) Close() error { return d.sql.Close() }
func (d *DB) Ping() error  { return d.sql.Ping() }

const userCols = `id, sub, email, name, status, created_at, seen_at`

func scanUser(row interface{ Scan(...any) error }) (*User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Sub, &u.Email, &u.Name, &u.Status, &u.CreatedAt, &u.SeenAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

// UpsertUser links a signed-in HOP ID to a local row and takes over what the sign-in ticket says. at is when the hub
// made the ticket (Unix seconds). A ticket is newer than any event before it, so it also repairs a status whose event
// was missed; what an even newer event has set stays. An empty status (a hub that does not send one) changes nothing.
func (d *DB) UpsertUser(sub, email, name, status string, at int64) (*User, error) {
	now, statusAt := time.Now().Unix(), at
	if status == "" {
		status, statusAt = StatusActive, -1 // the row is new, or older than no event at all
	}
	_, err := d.sql.Exec(`INSERT INTO users (sub, email, name, status, created_at, seen_at, status_at, profile_at)
		VALUES (?, ?, ?, ?, ?, ?, max(?, 0), ?)
		ON CONFLICT(sub) DO UPDATE SET seen_at = excluded.seen_at,
			email      = CASE WHEN excluded.profile_at >= profile_at THEN excluded.email ELSE email END,
			name       = CASE WHEN excluded.profile_at >= profile_at THEN excluded.name ELSE name END,
			profile_at = max(profile_at, excluded.profile_at),
			status     = CASE WHEN ? >= status_at THEN excluded.status ELSE status END,
			status_at  = max(status_at, excluded.status_at)`,
		sub, email, name, status, now, now, statusAt, at, statusAt)
	if err != nil {
		return nil, err
	}
	return d.UserBySub(sub)
}

func (d *DB) UserBySub(sub string) (*User, error) {
	return scanUser(d.sql.QueryRow(`SELECT `+userCols+` FROM users WHERE sub = ?`, sub))
}

// Tx is one change from the hub (an event, or a ticket that says "suspended"): all of it is stored, or nothing.
type Tx struct{ tx *sql.Tx }

func (d *DB) inTx(fn func(*Tx) error) error {
	tx, err := d.sql.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback() // does nothing after Commit
	if err := fn(&Tx{tx}); err != nil {
		return err
	}
	return tx.Commit()
}

// UpdateProfile changes name and email of an existing account, unless a newer profile is already here (applied is
// then false). at is when the hub sent it, in Unix seconds; 0 means unknown, and is applied.
func (t *Tx) UpdateProfile(sub, email, name string, at int64) (applied bool, err error) {
	res, err := t.tx.Exec(`UPDATE users SET email = ?, name = ?, profile_at = max(profile_at, ?)
		WHERE sub = ? AND (? = 0 OR profile_at <= ?)`, email, name, at, sub, at, at)
	return t.touched(sub, res, err)
}

// SetStatus sets the hub's status of an account by the same rule. Suspending also ends its sessions.
func (t *Tx) SetStatus(sub, status string, at int64) (applied bool, err error) {
	res, err := t.tx.Exec(`UPDATE users SET status = ?, status_at = max(status_at, ?)
		WHERE sub = ? AND (? = 0 OR status_at <= ?)`, status, at, sub, at, at)
	applied, err = t.touched(sub, res, err)
	if applied && status == StatusSuspended {
		_, err = t.DeleteSessions(sub)
	}
	return applied, err
}

// touched tells "something newer is here" (false) from "no such account" (ErrNotFound).
func (t *Tx) touched(sub string, res sql.Result, err error) (bool, error) {
	if err != nil {
		return false, err
	}
	if n, err := res.RowsAffected(); err != nil || n > 0 {
		return err == nil, err
	}
	return false, t.exists(sub)
}

func (t *Tx) exists(sub string) error {
	var one int
	err := t.tx.QueryRow(`SELECT 1 FROM users WHERE sub = ?`, sub).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// DeleteUser removes the account and, through the foreign key, its sessions, methods and bills.
func (t *Tx) DeleteUser(sub string) error {
	res, err := t.tx.Exec(`DELETE FROM users WHERE sub = ?`, sub)
	return mustTouch(res, err)
}

// DeleteSessions ends every session of an account; ErrNotFound when there is no such account.
func (t *Tx) DeleteSessions(sub string) (int64, error) {
	n, err := deleteSessions(t.tx, sub)
	if err == nil && n == 0 {
		err = t.exists(sub)
	}
	return n, err
}

// Suspend records a suspension the hub's sign-in ticket reports. An account that is not here stays unknown.
func (d *DB) Suspend(sub string, at int64) error {
	err := d.inTx(func(t *Tx) error { _, err := t.SetStatus(sub, StatusSuspended, at); return err })
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	return err
}

func mustTouch(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// ---- sessions ----

func (d *DB) CreateSession(hash string, userID int64, ttl time.Duration) error {
	_, err := d.sql.Exec(`INSERT INTO sessions (hash, user_id, expires_at, verified_at) VALUES (?, ?, ?, ?)`,
		hash, userID, time.Now().Add(ttl).Unix(), time.Now().Unix())
	return err
}

// SessionVerifiedAt is when the hub last vouched for this session: the moment
// its ticket was accepted (0 for a session older than the column).
func (d *DB) SessionVerifiedAt(hash string) (time.Time, error) {
	var at int64
	err := d.sql.QueryRow(`SELECT verified_at FROM sessions WHERE hash = ? AND expires_at > ?`, hash, time.Now().Unix()).Scan(&at)
	if err != nil {
		return time.Time{}, err
	}
	return time.Unix(at, 0), nil
}

// UserBySession returns the account behind a live session.
func (d *DB) UserBySession(hash string) (*User, error) {
	return scanUser(d.sql.QueryRow(`SELECT u.id, u.sub, u.email, u.name, u.status, u.created_at, u.seen_at
		FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires_at > ?`, hash, time.Now().Unix()))
}

func (d *DB) DeleteSession(hash string) error {
	_, err := d.sql.Exec(`DELETE FROM sessions WHERE hash = ?`, hash)
	return err
}

// SessionExists says whether there is a row for this session, also when its time is over. The browser's cookie lives as
// long as the row, so a cookie without a row belongs to a session that somebody ended: a sign-out at the hub, a block.
func (d *DB) SessionExists(hash string) (bool, error) {
	var n int
	err := d.sql.QueryRow(`SELECT COUNT(*) FROM sessions WHERE hash = ?`, hash).Scan(&n)
	return n > 0, err
}

// DeleteSessions ends every session of an account (an admin's action; the hub's events use Tx).
func (d *DB) DeleteSessions(sub string) (int64, error) { return deleteSessions(d.sql, sub) }

func deleteSessions(q interface {
	Exec(string, ...any) (sql.Result, error)
}, sub string) (int64, error) {
	res, err := q.Exec(`DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE sub = ?)`, sub)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// PurgeExpired drops dead sessions and event ids older than keep.
func (d *DB) PurgeExpired(keep time.Duration) error {
	now := time.Now()
	if _, err := d.sql.Exec(`DELETE FROM sessions WHERE expires_at <= ?`, now.Unix()); err != nil {
		return err
	}
	_, err := d.sql.Exec(`DELETE FROM events WHERE at < ?`, now.Add(-keep).Unix())
	return err
}

// ---- events ----

// ApplyEvent runs fn for an event id that was not handled before. The id and the change are stored together, so when
// the database fails the id is not stored either and the hub's next try is a first try again. first is false for an id
// already stored. An event about an account that is not here is handled too: its id is kept and err is ErrNotFound.
func (d *DB) ApplyEvent(id string, fn func(*Tx) error) (first bool, err error) {
	var missing error
	err = d.inTx(func(t *Tx) error {
		res, err := t.tx.Exec(`INSERT OR IGNORE INTO events (id, at) VALUES (?, ?)`, id, time.Now().Unix())
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil || n == 0 {
			return err
		}
		first = true
		if err := fn(t); errors.Is(err, ErrNotFound) {
			missing = err
			return nil
		} else {
			return err
		}
	})
	if err != nil {
		return false, err
	}
	return first, missing
}

// ---- numbers for the control center ----

type Stats struct {
	Users     int64 `json:"users"`
	Suspended int64 `json:"users_suspended"`
	Sessions  int64 `json:"sessions_live"`
	Active30d int64 `json:"users_active_30d"`
}

func (d *DB) Stats() (Stats, error) {
	var s Stats
	now := time.Now()
	err := d.sql.QueryRow(`SELECT
		(SELECT COUNT(*) FROM users),
		(SELECT COUNT(*) FROM users WHERE status = 'suspended'),
		(SELECT COUNT(*) FROM sessions WHERE expires_at > ?),
		(SELECT COUNT(*) FROM users WHERE seen_at > ?)`, now.Unix(), now.AddDate(0, 0, -30).Unix()).
		Scan(&s.Users, &s.Suspended, &s.Sessions, &s.Active30d)
	return s, err
}
