package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func familyOf(t *testing.T, srv *httptest.Server) (map[string]string, bool) {
	t.Helper()
	me := decode(t, mustGet(t, noRedirect(), srv.URL+"/api/v1/me"))
	l, ok := me["family"].([]any)
	out := map[string]string{}
	for _, x := range l {
		m := x.(map[string]any)
		out[m["slug"].(string)] = m["url"].(string)
	}
	return out, ok
}

// On a hub of your own /api/v1/me lists that hub's apps at the addresses the hub gives.
func TestFamilyFollowsTheOwnHub(t *testing.T) {
	hub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/hop/apps" || r.Header.Get("X-HOP-App") != "payhop" || r.Header.Get("X-HOP-Signature") == "" {
			http.Error(w, "no", http.StatusUnauthorized)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"ok": true, "data": []map[string]any{
			{"slug": "linkhop", "url": "https://go.example.org/", "status": "active"},
			{"slug": "biohop", "url": "https://bio.example.org", "status": "active", "hidden": true},
			{"slug": "notehop", "url": "https://note.example.org", "status": "maintenance"},
			{"slug": "pixelhop", "url": "javascript:alert(1)", "status": "active"},
			{"slug": "payhop", "url": "https://pay.example.org", "status": "active"},
		}})
	}))
	defer hub.Close()
	a, srv := newTestApp(t, true)
	a.cfg.SSOURL = hub.URL
	if got, ok := familyOf(t, srv); !ok || got["hub"] != hub.URL || len(got) != 1 {
		t.Fatalf("before the hub has answered: %v", got)
	}
	var got map[string]string
	for i := 0; i < 100; i++ {
		if got, _ = familyOf(t, srv); len(got) > 1 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if len(got) != 2 || got["hub"] != hub.URL || got["linkhop"] != "https://go.example.org" {
		t.Fatalf("family: %v", got)
	}
}

// The public family and an install without a hub get no list: the browser app has its own. Nobody is asked.
func TestFamilyIsLeftToTheBrowserOnThePublicHub(t *testing.T) {
	a, srv := newTestApp(t, true)
	a.cfg.SSOURL = "https://hub.hel.ink"
	if got, ok := familyOf(t, srv); ok || a.famReg.busy {
		t.Fatalf("public family: %v", got)
	}
	_, alone := newTestApp(t, false)
	if got, ok := familyOf(t, alone); ok {
		t.Fatalf("no hub: %v", got)
	}
}
