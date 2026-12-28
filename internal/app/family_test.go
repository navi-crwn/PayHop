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

// Signing out goes on only to the hub, an app the hub lists, or PayHop itself.
func TestSignOutOnlyFollowsTheFamily(t *testing.T) {
	a, _ := newTestApp(t, true)
	uk := []hubApp{{Slug: "notehop", URL: "https://note.example.co.uk/", Status: "active"}, {Slug: "biohop", URL: "https://bio.example.co.uk", Status: "off", Hidden: true}, {Slug: "x", URL: "javascript:alert(1)"}}
	for _, c := range []struct {
		u, hub, own string
		ok          bool
	}{
		{"https://hub.example.co.uk/", "https://hub.example.co.uk", "https://pay.example.co.uk", true},
		{"https://hub.example.co.uk:443/x?next=1", "https://hub.example.co.uk", "https://pay.example.co.uk", true},
		{"https://pay.example.co.uk/", "https://hub.example.co.uk", "https://pay.example.co.uk", true},
		{"https://note.example.co.uk/auth/sso/logout?next=x", "https://hub.example.co.uk", "https://pay.example.co.uk", true},
		{"https://bio.example.co.uk/auth/sso/logout", "https://hub.example.co.uk", "https://pay.example.co.uk", true}, // hidden or off: it may still hold a session
		{"https://evil.co.uk/x", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"https://old.example.co.uk/", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"http://note.example.co.uk/", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"https://note.example.co.uk:8443/", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"https://hub.example.co.uk@evil.co.uk/", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"https://hub.example.co.uk\\@evil.co.uk/", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"//evil.co.uk/", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"javascript:alert(1)", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"http://192.168.1.5:8000/logout/done", "http://192.168.1.5:8000", "http://192.168.1.5:8105", true}, // a hub in the home network
		{"http://192.168.1.6:8000/", "http://192.168.1.5:8000", "http://192.168.1.5:8105", false},
		{"http://127.0.0.1:8097/logout/done", "http://localhost:8097", "http://localhost:8105", true},
		{"http://localhost:8097/", "https://hub.example.co.uk", "https://pay.example.co.uk", false},
		{"https://hel.ink/", "https://hub.hel.ink", "https://pay.hel.ink", true}, // the public family goes by its domain
		{"https://note.hel.ink/auth/sso/logout", "https://hub.hel.ink", "https://pay.hel.ink", true},
		{"http://hel.ink/", "https://hub.hel.ink", "https://pay.hel.ink", false},
		{"https://hel.ink.evil.com/", "https://hub.hel.ink", "https://pay.hel.ink", false},
		{"https://evilhel.ink/", "https://hub.hel.ink", "https://pay.hel.ink", false},
	} {
		a.cfg.SSOURL, a.cfg.BaseURL = c.hub, c.own
		a.famReg.apps, a.famReg.freshUntil = uk, time.Now().Add(time.Hour)
		if got := a.familyURL(c.u); got != c.ok {
			t.Errorf("hub %s, next %q: %v", c.hub, c.u, got)
		}
	}
}

// Right after a start the list has not been read yet: signing out asks the hub once and waits for it, and a hub that is
// down is not asked again for every request.
func TestSignOutReadsTheListWhenItIsNotThereYet(t *testing.T) {
	asked, up := 0, true
	hub := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		if !up {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"data": []map[string]any{{"slug": "notehop", "url": "http://note.example.org"}}})
	}))
	defer hub.Close()
	next := "http://note.example.org/auth/sso/logout"
	for _, up = range []bool{true, false} {
		asked = 0
		a, _ := newTestApp(t, true)
		a.cfg.SSOURL = hub.URL
		apps := a.hubAppsNow()
		if (len(apps) == 1 && webOrigin(apps[0].URL) == webOrigin(next)) != up {
			t.Errorf("hub up %v: %v", up, apps)
		}
		a.hubAppsNow()
		a.hubAppsNow()
		if asked != 1 {
			t.Errorf("hub up %v: asked %d times", up, asked)
		}
	}
}
