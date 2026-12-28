package db

import (
	"database/sql"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

// A database made before sessions.verified_at existed opens, gains the column
// once, and its old sessions count as never verified (so they are re-checked).
func TestOpenMigratesOldSessionsTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`CREATE TABLE users (id INTEGER PRIMARY KEY, sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL)`,
		`CREATE TABLE sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)`,
		`INSERT INTO users (id, sub, created_at, seen_at) VALUES (1, 'a', 1, 1)`,
		`INSERT INTO sessions VALUES ('h-old', 1, ` + strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10) + `)`,
	} {
		if _, err := old.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	old.Close()

	for i := 0; i < 2; i++ { // twice: the migration is idempotent
		d, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		at, err := d.SessionVerifiedAt("h-old")
		if err != nil || at.Unix() != 0 {
			t.Fatalf("old session: %v %v", at, err)
		}
		if err := d.CreateSession("h-new", 1, time.Hour); err != nil {
			t.Fatal(err)
		}
		if at, err = d.SessionVerifiedAt("h-new"); err != nil || time.Since(at) > time.Minute {
			t.Fatalf("new session: %v %v", at, err)
		}
		_ = d.DeleteSession("h-new")
		d.Close()
	}
}

// A database from before saved methods existed gains the two tables, and
// opening it again keeps whatever was saved in between (the migration is
// idempotent and never touches rows).
func TestOpenAddsSavedTablesOnceAndKeepsRows(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v1.db")
	old, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`CREATE TABLE users (id INTEGER PRIMARY KEY, sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL)`,
		`CREATE TABLE sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, verified_at INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE events (id TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
		`INSERT INTO users (id, sub, created_at, seen_at) VALUES (1, 'a', 1, 1)`,
	} {
		if _, err := old.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	old.Close()

	for i := 0; i < 3; i++ {
		d, err := Open(path)
		if err != nil {
			t.Fatalf("open #%d: %v", i, err)
		}
		if i == 0 {
			if _, err := d.AddMethod(1, "epc", []byte("sealed"), "", 20); err != nil {
				t.Fatal(err)
			}
			if _, err := d.AddBill(1, []byte("sealed"), "", 200); err != nil {
				t.Fatal(err)
			}
		}
		ms, err := d.ListMethods(1)
		if err != nil || len(ms) != 1 || string(ms[0].Data) != "sealed" {
			t.Fatalf("open #%d: methods %v %v", i, ms, err)
		}
		d.Close()
	}
}

func TestSavedRowsGoWithTheAccountAndHonourLimits(t *testing.T) {
	d, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	u, _ := d.UpsertUser("s", "a@example.org", "A", StatusActive, 1)
	for i := 0; i < 3; i++ {
		if _, err := d.AddMethod(u.ID, "epc", []byte{byte(i)}, "", 3); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := d.AddMethod(u.ID, "epc", []byte{9}, "", 3); err != ErrLimit {
		t.Fatalf("4th with max 3: %v", err)
	}
	for i := 0; i < 7; i++ {
		if _, err := d.AddBill(u.ID, []byte{byte(i)}, "", 5); err != nil {
			t.Fatal(err)
		}
	}
	bs, _ := d.ListBills(u.ID)
	if len(bs) != 5 || bs[0].Data[0] != 6 || bs[4].Data[0] != 2 {
		t.Fatalf("bills kept: %d first %v", len(bs), bs)
	}
	if _, err := d.ApplyEvent("e", func(t *Tx) error { return t.DeleteUser("s") }); err != nil {
		t.Fatal(err)
	}
	if s, _ := d.SavedCounts(); s.Methods != 0 || s.Bills != 0 {
		t.Fatalf("rows survived the account: %+v", s)
	}
}

// Going back to 0.0.8 after an update: that version's own statements still work on the new database, and coming
// forward again an account it touched accepts the next event.
func TestAnEarlierVersionCanStillWriteTheDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "back.db")
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.UpsertUser("1", "a@example.org", "A", StatusActive, 100); err != nil {
		t.Fatal(err)
	}
	d.Close()
	old, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	for _, sub := range []string{"1", "2"} { // the sign-in of 0.0.8: a known account and a new one
		if _, err := old.Exec(`INSERT INTO users (sub, email, name, created_at, seen_at) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(sub) DO UPDATE SET email = excluded.email, name = excluded.name, seen_at = excluded.seen_at`, sub, "b@example.org", "B", 5, 5); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ { // and its two saves, which know nothing of named requests
		if _, err := old.Exec(`INSERT INTO methods (user_id, format, data, consent_at, created_at) VALUES (1, 'epc', 'x', 1, 1)`); err != nil {
			t.Fatal(err)
		}
		if _, err := old.Exec(`INSERT INTO bills (user_id, data, created_at) VALUES (1, 'x', 1)`); err != nil {
			t.Fatal(err)
		}
	}
	old.Close()
	if d, err = Open(path); err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	for _, sub := range []string{"1", "2"} {
		if first, err := d.ApplyEvent("e"+sub, func(t *Tx) error { _, err := t.SetStatus(sub, StatusSuspended, 200); return err }); err != nil || !first {
			t.Fatal(first, err)
		}
		if u, err := d.UserBySub(sub); err != nil || u.Name != "B" || u.Status != StatusSuspended {
			t.Fatalf("%s: %+v %v", sub, u, err)
		}
	}
}

// The database holds names, e-mail addresses and sessions: no other account on the computer may read it, also when an
// earlier version made the file. The rights of the group stay, a backup may use them.
func TestTheDatabaseIsPrivate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "p.db")
	private := func(when string, want os.FileMode) {
		t.Helper()
		d, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer d.Close()
		if _, err := d.UpsertUser("a", "a@example.test", "A", StatusActive, 1); err != nil {
			t.Fatal(err)
		}
		for _, f := range []string{path, path + "-wal", path + "-shm"} {
			st, err := os.Stat(f)
			if err != nil {
				t.Fatal(err)
			}
			if st.Mode().Perm() != want {
				t.Errorf("%s: %s has %v, want %v", when, filepath.Base(f), st.Mode().Perm(), want)
			}
		}
	}
	private("new", 0o600)
	if err := os.Chmod(path, 0o644); err != nil {
		t.Fatal(err)
	}
	private("made by an earlier version", 0o640)
}

// A page that still shows a deleted row sends that row's id. It must never be the id of what was saved after it.
func TestTheIdOfADeletedRowIsNeverUsedAgain(t *testing.T) {
	d, err := Open(filepath.Join(t.TempDir(), "ids.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	u, err := d.UpsertUser("a", "", "", StatusActive, 1)
	if err != nil {
		t.Fatal(err)
	}
	add := map[string]func() (int64, error){
		"methods": func() (int64, error) { return d.AddMethod(u.ID, "paypal", []byte("x"), "", 20) },
		"bills":   func() (int64, error) { return d.AddBill(u.ID, []byte("x"), "", 200) },
	}
	for table, save := range add {
		var last int64
		for i := 0; i < 5; i++ {
			id, err := save()
			if err != nil {
				t.Fatal(err)
			}
			if id <= last {
				t.Fatalf("%s: a new row got id %d after %d was deleted", table, id, last)
			}
			last = id
			if _, err := d.sql.Exec(`DELETE FROM `+table+` WHERE id = ?`, id); err != nil {
				t.Fatal(err)
			}
			time.Sleep(2 * time.Millisecond)
		}
	}
}
