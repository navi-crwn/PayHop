package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"
)

// post saves something under a request key, as the browser app does; it returns the status and the row's id.
func post(t *testing.T, c *http.Client, url, key string, body any) (int, float64) {
	t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest("POST", url, bytes.NewReader(b))
	req.Header.Set("X-Requested-With", "payhop")
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	res, err := c.Do(req)
	if err != nil {
		t.Error(err)
		return 0, 0
	}
	defer res.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(res.Body).Decode(&out)
	id, _ := out["id"].(float64)
	return res.StatusCode, id
}

// The answer to a save got lost (a timeout, a dropped connection) and the person presses Save again: the browser
// sends the same request key, and there is still one method and one bill.
func TestSavingAgainAfterALostAnswerDoesNotDouble(t *testing.T) {
	a, srv, _ := newSavedApp(t)
	c := noRedirect()
	signIn(t, c, srv.URL, "1", "Ana", "rp-1", "")
	bill := map[string]any{"format": "epc", "receiver": "Ana", "payload": "x", "consent": true}
	other := map[string]any{"format": "epc", "receiver": "Bo", "payload": "x", "consent": true}
	count := func(kind string) int { return len(list(t, c, srv.URL)[kind].([]any)) }

	for _, tc := range []struct {
		path, kind string
		body       any
	}{{"/api/v1/bills", "bills", bill}, {"/api/v1/methods", "methods", epcMethod(true)}} {
		code, first := post(t, c, srv.URL+tc.path, "key-0001", tc.body)
		again, second := post(t, c, srv.URL+tc.path, "key-0001", tc.body)
		if code != 201 || again != 201 || first == 0 || first != second || count(tc.kind) != 1 {
			t.Errorf("%s: %d id %v, again %d id %v, %d stored", tc.kind, code, first, again, second, count(tc.kind))
		}
		// saving the same thing on purpose is a new press, with a new key; without a key (an open old page) it works as before
		post(t, c, srv.URL+tc.path, "key-0002", tc.body)
		post(t, c, srv.URL+tc.path, "", tc.body)
		post(t, c, srv.URL+tc.path, "", tc.body)
		if n := count(tc.kind); n != 4 {
			t.Errorf("%s: %d stored, want 4", tc.kind, n)
		}
		if code, _ := post(t, c, srv.URL+tc.path, strings.Repeat("k", 201), tc.body); code != 400 {
			t.Errorf("%s: an overlong key: %d", tc.kind, code)
		}
	}
	// the same key with something else in it is something else: it is never dropped without a word
	if post(t, c, srv.URL+"/api/v1/bills", "key-0001", other); count("bills") != 5 {
		t.Errorf("a different bill under a used key was lost: %d", count("bills"))
	}
	// keys belong to one account
	bo := noRedirect()
	signIn(t, bo, srv.URL, "2", "Bo", "rp-2", "")
	if code, _ := post(t, bo, srv.URL+"/api/v1/bills", "key-0001", bill); code != 201 || len(list(t, bo, srv.URL)["bills"].([]any)) != 1 {
		t.Errorf("another account with the same key: %d", code)
	}
	// both requests at the same moment
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); post(t, bo, srv.URL+"/api/v1/methods", "key-0009", epcMethod(true)) }()
	}
	wg.Wait()
	if n := len(list(t, bo, srv.URL)["methods"].([]any)); n != 1 {
		t.Errorf("eight at once: %d stored", n)
	}
	// the last free place: trying again finds the method that was stored, not a full list
	for n := count("methods"); n < MaxMethods-1; n++ {
		post(t, c, srv.URL+"/api/v1/methods", "", epcMethod(true))
	}
	_, first := post(t, c, srv.URL+"/api/v1/methods", "key-last", epcMethod(true))
	if code, second := post(t, c, srv.URL+"/api/v1/methods", "key-last", epcMethod(true)); code != 201 || second != first {
		t.Errorf("the last place, again: %d", code)
	}
	if code, _ := post(t, c, srv.URL+"/api/v1/methods", "key-more", epcMethod(true)); code != 409 {
		t.Errorf("one more than fits: %d", code)
	}
	_ = a
}
