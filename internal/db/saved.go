package db

import (
	"database/sql"
	"errors"
	"time"
)

// Saved payment methods and bill history. The data column is always ciphertext
// made by package vault; the plain columns hold nothing personal (the payment
// format, timestamps). Rows go with their account (ON DELETE CASCADE).

var ErrLimit = errors.New("limit reached")

// Counts is how many saved rows exist. Only tests use it: nothing about saved data leaves the app,
// not even a count (/hop/stats carries accounts and sessions only).
type Counts struct{ Methods, Bills int64 }

func (d *DB) SavedCounts() (Counts, error) {
	var c Counts
	err := d.sql.QueryRow(`SELECT (SELECT COUNT(*) FROM methods), (SELECT COUNT(*) FROM bills)`).Scan(&c.Methods, &c.Bills)
	return c, err
}

// Row is one stored item: its id, the sealed data and when it was made.
type Row struct {
	ID        int64
	Format    string // methods only
	Data      []byte
	ConsentAt int64 // methods only
	CreatedAt int64
}

// newID is the SQL for the id of a new row: the time in milliseconds, or one more than the highest id when that is higher.
// SQLite on its own gives the id of a deleted last row to the next one, and then a page that still shows the deleted row
// would delete the new one in its place. Ids keep growing, so the order of the list is the order of saving.
func newID(table string) string {
	return `max((SELECT COALESCE(MAX(id), 0) + 1 FROM ` + table + `), CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))`
}

// AddMethod stores a sealed method unless the account already has max of them. One statement, so two
// requests at the same moment cannot both take the last place. request names the save ("" when the browser
// gave it no name): the same one again stores nothing and returns the id of the row that is there.
func (d *DB) AddMethod(userID int64, format string, data []byte, request string, max int) (int64, error) {
	now := time.Now().Unix()
	res, err := d.sql.Exec(`INSERT INTO methods (id, user_id, format, data, consent_at, created_at, request)
		SELECT `+newID("methods")+`, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM methods WHERE user_id = ?) < ?
		ON CONFLICT (user_id, request) WHERE request <> '' DO NOTHING`,
		userID, format, data, now, now, request, userID, max)
	if err != nil {
		return 0, err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return res.LastInsertId()
	}
	if request == "" {
		return 0, ErrLimit
	}
	var id int64
	err = d.sql.QueryRow(`SELECT id FROM methods WHERE user_id = ? AND request = ?`, userID, request).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrLimit
	}
	return id, err
}

func (d *DB) ListMethods(userID int64) ([]Row, error) {
	rows, err := d.sql.Query(`SELECT id, format, data, consent_at, created_at FROM methods WHERE user_id = ? ORDER BY id DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		if err := rows.Scan(&r.ID, &r.Format, &r.Data, &r.ConsentAt, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (d *DB) DeleteMethod(userID, id int64) error {
	res, err := d.sql.Exec(`DELETE FROM methods WHERE id = ? AND user_id = ?`, id, userID)
	return mustTouch(res, err)
}

func (d *DB) DeleteMethods(userID int64) (int64, error) {
	res, err := d.sql.Exec(`DELETE FROM methods WHERE user_id = ?`, userID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// AddBill stores a sealed bill and drops the account's oldest ones beyond keep. request is as in AddMethod.
func (d *DB) AddBill(userID int64, data []byte, request string, keep int) (int64, error) {
	tx, err := d.sql.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`INSERT INTO bills (id, user_id, data, created_at, request) VALUES (`+newID("bills")+`, ?, ?, ?, ?)
		ON CONFLICT (user_id, request) WHERE request <> '' DO NOTHING`, userID, data, time.Now().Unix(), request)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	if n, _ := res.RowsAffected(); n == 0 {
		err := tx.QueryRow(`SELECT id FROM bills WHERE user_id = ? AND request = ?`, userID, request).Scan(&id)
		return id, err
	}
	if _, err := tx.Exec(`DELETE FROM bills WHERE user_id = ? AND id NOT IN
		(SELECT id FROM bills WHERE user_id = ? ORDER BY id DESC LIMIT ?)`, userID, userID, keep); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

func (d *DB) ListBills(userID int64) ([]Row, error) {
	rows, err := d.sql.Query(`SELECT id, data, created_at FROM bills WHERE user_id = ? ORDER BY id DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		if err := rows.Scan(&r.ID, &r.Data, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (d *DB) DeleteBill(userID, id int64) error {
	res, err := d.sql.Exec(`DELETE FROM bills WHERE id = ? AND user_id = ?`, id, userID)
	return mustTouch(res, err)
}

func (d *DB) DeleteBills(userID int64) (int64, error) {
	res, err := d.sql.Exec(`DELETE FROM bills WHERE user_id = ?`, userID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// Resealed is a row whose data was rewritten: kind is "method" or "bill".
type Resealed struct {
	Kind   string
	ID     int64
	UserID int64
	Data   []byte
}

// Reseal walks every stored row in one transaction and lets fn return new
// ciphertext for it (nil keeps the row as it is). It is what `payhop reencrypt`
// uses after a key rotation. It returns how many rows were rewritten; any
// error rolls everything back.
func (d *DB) Reseal(fn func(kind string, userID int64, data []byte) ([]byte, error)) (int, error) {
	tx, err := d.sql.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var all []Resealed
	for _, kind := range []string{"method", "bill"} {
		table := map[string]string{"method": "methods", "bill": "bills"}[kind]
		rows, err := tx.Query(`SELECT id, user_id, data FROM ` + table)
		if err != nil {
			return 0, err
		}
		for rows.Next() {
			var r Resealed
			r.Kind = kind
			if err := rows.Scan(&r.ID, &r.UserID, &r.Data); err != nil {
				rows.Close()
				return 0, err
			}
			all = append(all, r)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return 0, err
		}
		rows.Close()
	}
	changed := 0
	for _, r := range all {
		nd, err := fn(r.Kind, r.UserID, r.Data)
		if err != nil {
			return 0, err
		}
		if nd == nil {
			continue
		}
		table := map[string]string{"method": "methods", "bill": "bills"}[r.Kind]
		if _, err := tx.Exec(`UPDATE `+table+` SET data = ? WHERE id = ?`, nd, r.ID); err != nil {
			return 0, err
		}
		changed++
	}
	return changed, tx.Commit()
}
