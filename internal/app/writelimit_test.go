package app

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"testing"
	"time"
)

// Changes to saved data are counted per account: over the limit nothing is saved or deleted, the answer is 429 with
// Retry-After, reading still works, and nobody else is held up.
func TestWritesAreLimitedPerAccount(t *testing.T) {
	a, srv, _ := newSavedApp(t)
	a.writes.perMinute, a.writes.perHour = 3, 5
	now := time.Now()
	a.writes.now = func() time.Time { return now }
	c := noRedirect()
	signIn(t, c, srv.URL, "1", "Ana", "wl-1", "")
	bill := map[string]any{"format": "epc", "payload": "x", "consent": true}

	// refused before the count: no header a cross-site form cannot send, and no sign-in
	res, _ := c.Post(srv.URL+"/api/v1/bills", "text/plain", nil)
	res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatalf("no header: %d", res.StatusCode)
	}
	for i := 0; i < 3; i++ {
		if code, out := call(t, c, "POST", srv.URL+"/api/v1/bills", bill); code != 201 {
			t.Fatalf("bill %d: %d %v", i, code, out)
		}
	}
	id := int(list(t, c, srv.URL)["bills"].([]any)[0].(map[string]any)["id"].(float64))
	for _, tc := range []struct {
		m, p string
		body any
	}{
		{"POST", "/api/v1/bills", bill}, {"POST", "/api/v1/methods", epcMethod(true)},
		{"DELETE", fmt.Sprintf("/api/v1/bills/%d", id), nil}, {"DELETE", "/api/v1/bills", nil},
		{"DELETE", "/api/v1/methods/1", nil}, {"DELETE", "/api/v1/methods", nil},
	} {
		b, _ := json.Marshal(tc.body)
		req, _ := http.NewRequest(tc.m, srv.URL+tc.p, bytes.NewReader(b))
		req.Header.Set("X-Requested-With", "payhop")
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		out := decode(t, res)
		wait, _ := strconv.Atoi(res.Header.Get("Retry-After"))
		if res.StatusCode != 429 || out["error"] != "rate_limited" || wait != 60 || out["retry_after"] != float64(wait) {
			t.Errorf("%s %s: %d %v Retry-After %q", tc.m, tc.p, res.StatusCode, out, res.Header.Get("Retry-After"))
		}
	}
	if n := len(list(t, c, srv.URL)["bills"].([]any)); n != 3 { // reading is not a change
		t.Fatalf("a refused change was made: %d bills", n)
	}
	// another browser of the same account shares the count, another account does not
	same, other := noRedirect(), noRedirect()
	signIn(t, same, srv.URL, "1", "Ana", "wl-2", "")
	signIn(t, other, srv.URL, "2", "Bo", "wl-3", "")
	if code, _ := call(t, same, "POST", srv.URL+"/api/v1/bills", bill); code != 429 {
		t.Fatalf("a second browser gets its own allowance: %d", code)
	}
	if code, _ := call(t, other, "POST", srv.URL+"/api/v1/bills", bill); code != 201 {
		t.Fatalf("another account is held up: %d", code)
	}
	// a minute later there is room again, until the hour is used up
	now = now.Add(time.Minute)
	for i, want := range []int{201, 201, 429} {
		if code, _ := call(t, c, "POST", srv.URL+"/api/v1/bills", bill); code != want {
			t.Fatalf("after a minute, change %d: %d, want %d", i, code, want)
		}
	}
	now = now.Add(time.Hour)
	if code, _ := call(t, c, "POST", srv.URL+"/api/v1/bills", bill); code != 201 {
		t.Fatalf("after an hour: %d", code)
	}
}

func TestWriteLimitForgetsIdleAccounts(t *testing.T) {
	l := newWriteLimit()
	now := time.Now()
	l.now = func() time.Time { return now }
	for i := 0; i < 50; i++ {
		l.take(strconv.Itoa(i))
	}
	now = now.Add(2 * time.Hour)
	l.take("x")
	if len(l.m) != 1 {
		t.Fatalf("%d accounts still in memory", len(l.m))
	}
}

// The list says how many rows count against the limits, also the ones this key cannot open.
func TestTotalsCountUnreadableRows(t *testing.T) {
	a, srv, _ := newSavedApp(t)
	c := noRedirect()
	signIn(t, c, srv.URL, "1", "Ana", "wl-4", "")
	call(t, c, "POST", srv.URL+"/api/v1/methods", epcMethod(true))
	u, _ := a.db.UserBySub("1")
	if _, err := a.db.AddMethod(u.ID, "epc", []byte("not ours"), "", MaxMethods); err != nil {
		t.Fatal(err)
	}
	got := list(t, c, srv.URL)
	if len(got["methods"].([]any)) != 1 || got["methods_total"] != float64(2) || got["bills_total"] != float64(0) || got["unreadable"] != float64(1) {
		t.Fatalf("totals: %v", got)
	}
}
