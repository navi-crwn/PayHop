package app

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"testing"
	"time"

	"github.com/navi-crwn/PayHop/internal/db"
)

// sendEvent pushes one account event made at the given time (zero: the event does not say) and returns the answer.
func sendEvent(t *testing.T, srv *httptest.Server, id, typ string, at time.Time, data map[string]any) (int, map[string]any) {
	t.Helper()
	e := map[string]any{"id": id, "type": typ, "data": data}
	if !at.IsZero() {
		e["at"] = at.Format(time.RFC3339)
	}
	body, _ := json.Marshal(e)
	res := signed(t, srv, "helink", "POST", "/hop/events", body)
	code := res.StatusCode
	out, _ := decode(t, res)["data"].(map[string]any)
	return code, out
}

// signInAt signs in with a ticket the hub made at the given time; an empty status is left out of the ticket.
func signInAt(t *testing.T, c *http.Client, base, name, jti, status string, at time.Time) string {
	t.Helper()
	res, err := c.Get(base + "/auth/sso?next=%2F")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	loc, _ := url.Parse(res.Header.Get("Location"))
	claims := map[string]any{"sub": "42", "aud": "payhop", "email": "b@example.org", "name": name,
		"state": loc.Query().Get("state"), "iat": at.Unix(), "exp": at.Add(2 * time.Minute).Unix(), "jti": jti, "v": 1}
	if status != "" {
		claims["status"] = status
	}
	if res, err = c.Get(base + "/auth/sso/callback?ticket=" + url.QueryEscape(ticket(t, claims))); err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	return res.Header.Get("Location")
}

func status(t *testing.T, a *App) *db.User {
	t.Helper()
	u, err := a.db.UserBySub("42")
	if err != nil {
		t.Fatal(err)
	}
	return u
}

// The hub tries again for hours, so "suspended" can arrive after the "active" that followed it.
func TestALateEventNeverBeatsANewerOne(t *testing.T) {
	a, srv := newTestApp(t, true)
	now := time.Now()
	c := noRedirect()
	signInAt(t, c, srv.URL, "Budi", "o-1", "active", now.Add(-time.Minute))
	st := func(s string) map[string]any { return map[string]any{"sub": "42", "status": s} }

	sendEvent(t, srv, "o-active", "account.status", now.Add(10*time.Minute), st("active"))
	code, out := sendEvent(t, srv, "o-late", "account.status", now, st("suspended"))
	if code != 200 || out["ignored"] != true || status(t, a).Status != "active" || meName(t, c, srv.URL) != "Budi" {
		t.Fatalf("a late suspension won: %d %v %s", code, out, status(t, a).Status)
	}
	// in the right order it counts, and ends the sign-in
	if _, out = sendEvent(t, srv, "o-new", "account.status", now.Add(20*time.Minute), st("suspended")); out["status"] != "suspended" || meName(t, c, srv.URL) != nil {
		t.Fatalf("a newer suspension: %v", out)
	}
	if _, out = sendEvent(t, srv, "o-late2", "account.status", now.Add(15*time.Minute), st("active")); out["ignored"] != true || status(t, a).Status != "suspended" {
		t.Fatalf("a late reinstatement won: %v", out)
	}
	// an event that does not say when it was made is applied, as before; one without a status changes nothing
	if sendEvent(t, srv, "o-none", "account.status", time.Time{}, st("active")); status(t, a).Status != "active" {
		t.Fatal("no at: not applied")
	}
	sendEvent(t, srv, "o-s", "account.status", now.Add(30*time.Minute), st("suspended"))
	if _, out = sendEvent(t, srv, "o-empty", "account.status", now.Add(40*time.Minute), map[string]any{"sub": "42"}); out["ignored"] != true || status(t, a).Status != "suspended" {
		t.Fatalf("no status in the event: %v", out)
	}
}

func TestProfileEventsKeepTheNewestNameAndNeverTheStatus(t *testing.T) {
	a, srv := newTestApp(t, true)
	now := time.Now()
	signInAt(t, noRedirect(), srv.URL, "Ticket", "p-1", "active", now)
	prof := func(n string) map[string]any {
		return map[string]any{"sub": "42", "name": n, "email": "n@example.org", "status": "active"}
	}

	if sendEvent(t, srv, "p-old", "profile.updated", now.Add(-time.Hour), prof("Older than the ticket")); status(t, a).Name != "Ticket" {
		t.Fatalf("name: %s", status(t, a).Name)
	}
	sendEvent(t, srv, "p-new", "profile.updated", now.Add(2*time.Minute), prof("Newest"))
	if code, out := sendEvent(t, srv, "p-late", "profile.updated", now.Add(time.Minute), prof("Late")); code != 200 || out["ignored"] != true || status(t, a).Name != "Newest" {
		t.Fatalf("late profile: %d %v %s", code, out, status(t, a).Name)
	}
	// the two kinds are kept apart: a profile sent later does not make this older suspension late, nor lift it
	sendEvent(t, srv, "p-s", "account.status", now.Add(time.Minute), map[string]any{"sub": "42", "status": "suspended"})
	sendEvent(t, srv, "p-n2", "profile.updated", now.Add(3*time.Minute), prof("Edited"))
	if u := status(t, a); u.Status != "suspended" || u.Name != "Edited" {
		t.Fatalf("after a profile edit: %+v", u)
	}
}

// "active" never arrived: signing in through the hub puts it right, and the suspension that is still under way is old.
func TestSigningInRepairsAMissedReinstatement(t *testing.T) {
	a, srv := newTestApp(t, true)
	now := time.Now()
	signInAt(t, noRedirect(), srv.URL, "Budi", "r-1", "active", now.Add(-50*time.Second))
	sendEvent(t, srv, "r-s", "account.status", now.Add(-30*time.Second), map[string]any{"sub": "42", "status": "suspended"})

	// a ticket from before the suspension does not lift it, nor does one that says nothing about the status
	if got := signInAt(t, noRedirect(), srv.URL, "Budi", "r-2", "active", now.Add(-40*time.Second)); got != "/?auth=suspended" {
		t.Fatalf("a ticket older than the suspension: %s", got)
	}
	if got := signInAt(t, noRedirect(), srv.URL, "Budi", "r-3", "", now); got != "/?auth=suspended" {
		t.Fatalf("a ticket without a status: %s", got)
	}
	c := noRedirect()
	if got := signInAt(t, c, srv.URL, "Budi", "r-4", "active", now); got != "/dashboard?_rc=1" || meName(t, c, srv.URL) != "Budi" || status(t, a).Status != "active" {
		t.Fatalf("still locked out: %s", got)
	}
	sendEvent(t, srv, "r-late", "account.status", now.Add(-20*time.Second), map[string]any{"sub": "42", "status": "suspended"})
	if meName(t, c, srv.URL) != "Budi" {
		t.Fatal("a suspension from before the sign-in ended it")
	}
	// a ticket that says "suspended" is remembered, and makes no account of its own
	if got := signInAt(t, noRedirect(), srv.URL, "Budi", "r-5", "suspended", now.Add(time.Second)); got != "/?auth=suspended" || status(t, a).Status != "suspended" || meName(t, c, srv.URL) != nil {
		t.Fatalf("a suspended ticket: %s", got)
	}
	b, other := newTestApp(t, true)
	signInAt(t, noRedirect(), other.URL, "Budi", "r-6", "suspended", now)
	if _, err := b.db.UserBySub("42"); err != db.ErrNotFound {
		t.Fatalf("a refused sign-in made an account: %v", err)
	}
}

// When the database fails the hub gets a 5xx, and its next try with the same id is applied, not called a duplicate.
func TestAFailedEventIsTriedAgain(t *testing.T) {
	a, srv := newTestApp(t, true)
	path := filepath.Join(t.TempDir(), "e.db")
	d, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	a.db = d
	raw, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	now := time.Now()
	signInAt(t, noRedirect(), srv.URL, "Budi", "f-1", "active", now)
	// the change itself goes through and the session clean-up after it fails: nothing of either may stay
	if _, err := raw.Exec(`CREATE TRIGGER broken BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`); err != nil {
		t.Fatal(err)
	}
	ev := map[string]any{"sub": "42", "status": "suspended"}
	for i := 0; i < 2; i++ {
		if code, out := sendEvent(t, srv, "f-s", "account.status", now.Add(time.Minute), ev); code != 500 || status(t, a).Status != "active" {
			t.Fatalf("try %d while the database fails: %d %v %s", i, code, out, status(t, a).Status)
		}
	}
	if _, err := raw.Exec(`DROP TRIGGER broken`); err != nil {
		t.Fatal(err)
	}
	if code, out := sendEvent(t, srv, "f-s", "account.status", now.Add(time.Minute), ev); code != 200 || out["duplicate"] == true || status(t, a).Status != "suspended" {
		t.Fatalf("the next try: %d %v", code, out)
	}
	if _, out := sendEvent(t, srv, "f-s", "account.status", now.Add(time.Minute), ev); out["duplicate"] != true {
		t.Fatalf("a repeat: %v", out)
	}
}
