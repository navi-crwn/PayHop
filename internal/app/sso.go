package app

import (
	"crypto/hmac"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/navi-crwn/PayHop/internal/db"
	"github.com/navi-crwn/PayHop/internal/hop"
)

// Sign-in with HOP ID, the same flow as NoteHop (internal/app/sso.go there):
// the hub at PAYHOP_SSO_URL owns the account; PayHop sends the visitor to
// <hub>/sso/<client>, gets back a short-lived ticket signed with this app's
// registry secret, and keeps a local row keyed by the hub's id (sub) plus a
// session cookie. A guest never needs any of this: generating a QR and splitting a bill work signed out.

const (
	ssoCookie     = "ph_sso"
	sessionCookie = "ph_session"
	sessionTTL    = 30 * 24 * time.Hour
)

// recheckAfter is how long the hub's word is trusted. A session older than
// this is not shown as an account and does not open /dashboard until the
// browser has been through the hub again, which costs nothing while the same
// HOP ID is still signed in there and swaps the account if it is not. A var so
// tests can move it.
var recheckAfter = 5 * time.Minute

// The signed-in workspace is the /dashboard page of the browser app. It used to
// live at /account; a sign-in or re-check that still names that old address is
// treated as the dashboard (isDashboard) and lands on /dashboard.
const dashboardPath = "/dashboard"

// isDashboard says whether a local path (with or without a query or a #tab) is the
// signed-in dashboard, under its address or the old /account one.
func isDashboard(p string) bool {
	p, _ = splitPath(p)
	p = strings.TrimRight(p, "/")
	return p == dashboardPath || p == "/account"
}

// dashboardAddress is a dashboard path (isDashboard) under today's address. What follows the path stays: the
// open tab is in the fragment (/dashboard#history).
func dashboardAddress(p string) string {
	_, rest := splitPath(p)
	return dashboardPath + rest
}

// splitPath cuts a local address where its query or fragment begins.
func splitPath(p string) (path, rest string) {
	if i := strings.IndexAny(p, "?#"); i >= 0 {
		return p[:i], p[i:]
	}
	return p, ""
}

// withMark adds _rc=1 to the query of a local address, in front of its fragment.
func withMark(dest string) string {
	base, frag, hasFrag := strings.Cut(dest, "#")
	if strings.Contains(base, "?") {
		base += "&_rc=1"
	} else {
		base += "?_rc=1"
	}
	if hasFrag {
		base += "#" + frag
	}
	return base
}

// usedTickets remembers ticket ids until they expire, so each works once.
type usedTickets struct {
	sync.Mutex
	m map[string]int64
}

func (u *usedTickets) first(jti string, exp int64) bool {
	u.Lock()
	defer u.Unlock()
	now := time.Now().Unix()
	for k, e := range u.m {
		if e < now {
			delete(u.m, k)
		}
	}
	if _, seen := u.m[jti]; seen {
		return false
	}
	u.m[jti] = exp
	return true
}

// safeNext keeps post-login redirects on this site. Browsers drop tabs and
// line breaks from a URL and read a backslash as a slash, so "/<tab>/host"
// would leave the site: control characters and backslashes are refused.
func safeNext(next string) string {
	if !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") || strings.ContainsFunc(next, func(r rune) bool {
		return r < ' ' || r == 0x7f || r == '\\'
	}) {
		return "/"
	}
	return next
}

func (a *App) ssoStart(w http.ResponseWriter, r *http.Request) {
	if !a.cfg.SSOEnabled() {
		http.NotFound(w, r)
		return
	}
	state := randToken(32)
	next := ""
	if n := r.FormValue("next"); n != "" {
		next = safeNext(n)
	}
	// prompt=none: the hub must never show a login page. It answers with a ticket, or with
	// error=login_required to the callback, which then ends this app's session.
	silent := r.FormValue("prompt") == "none"
	// The hub's launcher starts this flow with no page behind it (next is empty or the home page), and that
	// person belongs on the account page. PayHop's own Sign in link on a page says back=1: it returns to that
	// page (build those links with signInHref in web/src/lib/account.svelte.ts, never by hand). A quiet re-check always comes from a page, so it keeps its own path.
	if !silent && (next == "" || next == "/") && r.FormValue("back") != "1" {
		next = dashboardPath
	}
	if isDashboard(next) {
		next = dashboardAddress(next)
	}
	mark := state + "|" + url.QueryEscape(next)
	if silent {
		mark += "|none"
	}
	http.SetCookie(w, &http.Cookie{Name: ssoCookie, Value: mark,
		Path: "/auth/", HttpOnly: true, Secure: a.cfg.SecureCookies, SameSite: http.SameSiteLaxMode, MaxAge: 900})
	q := url.Values{"state": {state}, "return_to": {a.cfg.BaseURL + "/auth/sso/callback"}}
	if silent {
		q.Set("prompt", "none")
	}
	http.Redirect(w, r, a.cfg.SSOURL+"/sso/"+url.PathEscape(a.cfg.SSOClient)+"?"+q.Encode(), http.StatusFound)
}

func (a *App) ssoCallback(w http.ResponseWriter, r *http.Request) {
	if !a.cfg.SSOEnabled() {
		http.NotFound(w, r)
		return
	}
	c, err := r.Cookie(ssoCookie)
	if err != nil {
		a.authFail(w, r, "expired")
		return
	}
	state, rest, _ := strings.Cut(c.Value, "|")
	next, flag, _ := strings.Cut(rest, "|")
	next, _ = url.QueryUnescape(next)
	silent := flag == "none"
	if e := r.FormValue("error"); e != "" {
		// Only the answer to a silent check, carrying our own state, counts: the hub has no
		// session for this browser, so whatever account this app still held is not valid.
		if !silent || e != "login_required" || !hmac.Equal([]byte(r.FormValue("state")), []byte(state)) {
			a.authFail(w, r, "invalid")
			return
		}
		a.endSession(w, r)
		http.SetCookie(w, &http.Cookie{Name: ssoCookie, Path: "/auth/", MaxAge: -1})
		if isDashboard(next) {
			http.Redirect(w, r, "/auth/sso?next="+url.QueryEscape(dashboardAddress(next)), http.StatusSeeOther)
		} else {
			http.Redirect(w, r, safeNext(next), http.StatusSeeOther)
		}
		return
	}
	t, err := hop.ParseTicket(r.FormValue("ticket"), a.cfg.SSOSecret, time.Now())
	// A ticket must name this app (aud = its slug); one for another app, or none, must not work here.
	if err != nil || !hmac.Equal([]byte(t.State), []byte(state)) || t.Aud != a.cfg.SSOClient || !a.used.first(t.Jti, t.Exp) {
		a.authFail(w, r, "invalid")
		return
	}
	// The hub never issues a ticket for an inactive account; refuse one that says otherwise, and remember it.
	if t.Status != "" && t.Status != db.StatusActive {
		if err := a.db.Suspend(t.Sub, t.Iat); err != nil {
			log.Printf("sso: %v", err)
		}
		a.authFail(w, r, "suspended")
		return
	}
	// The ticket is the hub's latest word, so an "active" event that never arrived no longer locks anyone out.
	u, err := a.db.UpsertUser(t.Sub, clip(t.Email, 254), clip(t.Name, 80), t.Status, t.Iat)
	if err != nil {
		log.Printf("sso: %v", err)
		a.authFail(w, r, "failed")
		return
	}
	if u.Status == db.StatusSuspended {
		a.authFail(w, r, "suspended")
		return
	}
	// Whatever session this browser held belongs to whoever was signed in
	// before; the hub has just vouched for someone, so that row ends here.
	if c, err := r.Cookie(sessionCookie); err == nil && c.Value != "" {
		if old, err := a.db.UserBySession(hashHex(c.Value)); err == nil && old.Sub != u.Sub {
			log.Printf("sso: browser switched account, old session ended")
		}
		_ = a.db.DeleteSession(hashHex(c.Value))
	}
	tok := randToken(32)
	if err := a.db.CreateSession(hashHex(tok), u.ID, sessionTTL); err != nil {
		log.Printf("session: %v", err)
		a.authFail(w, r, "failed")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: tok, Path: "/", HttpOnly: true, Secure: a.cfg.SecureCookies,
		SameSite: http.SameSiteLaxMode, MaxAge: int(sessionTTL.Seconds())})
	http.SetCookie(w, &http.Cookie{Name: ssoCookie, Path: "/auth/", MaxAge: -1})
	if next == "" {
		next = dashboardPath
	}
	dest := safeNext(next)
	// ?_rc=1 says "you have just been through the hub". If the session is still not readable
	// when the page asks for it (cookies blocked), the page shows an error instead of going round again.
	if silent || isDashboard(dest) {
		dest = withMark(dest)
	}
	http.Redirect(w, r, dest, http.StatusSeeOther)
}

func (a *App) currentUser(r *http.Request) *db.User {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return nil
	}
	u, err := a.db.UserBySession(hashHex(c.Value))
	if err != nil || u.Status != db.StatusActive {
		return nil
	}
	return u
}

// verifiedUser is the account to show: the session's, but only while the hub
// has vouched for it recently. A stale session may belong to an account that
// is no longer the one signed in at the hub (switched without signing out, or
// signed out in another browser), so it counts as nobody until the next trip
// through the hub.
func (a *App) verifiedUser(r *http.Request) *db.User {
	u, fresh := a.sessionState(r)
	if !fresh {
		return nil
	}
	return u
}

// sessionState is the account behind the cookie (nil when there is none) and whether the hub
// vouched for it recently, or cannot be asked right now (hub down). A live but not fresh session with the hub up
// is "stale": worth one silent trip to the hub.
func (a *App) sessionState(r *http.Request) (*db.User, bool) {
	u := a.currentUser(r)
	if u == nil {
		return nil, false
	}
	c, _ := r.Cookie(sessionCookie)
	at, err := a.db.SessionVerifiedAt(hashHex(c.Value))
	if err == nil && time.Since(at) <= recheckAfter {
		return u, true
	}
	// Family rule: while the hub cannot be reached the session this app already holds stays trusted. Nobody is sent
	// to the hub, signed out or treated as a guest because of an outage; the check happens once the hub answers again.
	if a.cfg.SSOEnabled() && !a.hubUp() {
		return u, true
	}
	return u, false
}

// apiMe tells the browser whether someone is signed in. It always answers 200
// so a guest's console stays clean; sso:false means sign-in is not set up here.
func (a *App) apiMe(w http.ResponseWriter, r *http.Request) {
	// version is for the Feedback link, which tells the form which release the person was using
	out := map[string]any{"sso": a.cfg.SSOEnabled(), "signed_in": false, "version": a.cfg.Version}
	if u, fresh := a.sessionState(r); u != nil && !fresh {
		// The page may re-check once, quietly, through the hub, but never when the hub is down:
		// the browser would be sent to its own error page. Then the page simply acts as a guest.
		if a.cfg.SSOEnabled() && a.hubUp() {
			out["stale"] = true
		}
	} else if u != nil {
		out["signed_in"] = true
		out["name"] = u.Name
		out["email"] = u.Email
		// Whose split bill the browser keeps. With the secret, so that the account cannot be read back from it, and from
		// the account's number, so that it stays when the address changes.
		out["mark"] = hashHex(a.cfg.SSOSecret + "|kept in this browser|" + u.Sub)[:16]
	}
	// A sign-in that ran out is not a sign-out: what this browser keeps for the account waits for the same person
	// (web/src/lib/split-draft.js). After a sign-out it is removed. This is the one that came from the hub.
	if c, err := r.Cookie(sessionCookie); err == nil && c.Value != "" && out["signed_in"] == false {
		if known, err := a.db.SessionExists(hashHex(c.Value)); err == nil && !known {
			out["signed_out"] = true
		}
	}
	if a.cfg.SSOEnabled() {
		out["hub_url"] = a.cfg.SSOURL
		if fam := a.family(); fam != nil {
			out["family"] = fam // the apps of this hub; absent on the public family, whose list the browser app ships
		}
		// Signing out ends the session here at once, then goes to the hub, which signs the person out of every app
		// (by an event that may take a moment); return= brings them back to this app afterwards.
		hubOut := a.cfg.SSOURL + "/logout"
		if a.cfg.BaseURL != "" {
			hubOut += "?return=" + url.QueryEscape(a.cfg.BaseURL+"/")
		}
		out["logout_url"] = "/auth/sso/logout?next=" + url.QueryEscape(hubOut)
	}
	writeJSON(w, http.StatusOK, out)
}

// apiLogout ends only this app's session (the hub's chained logout is the
// normal way out; this is for a stale cookie or a hub that is down).
func (a *App) apiLogout(w http.ResponseWriter, r *http.Request) {
	a.signOut(w, r)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// signedOutCookie is a note for the next page in this browser: somebody signed out, remove what is kept here for the
// account. The page reads and deletes it (takeSignOut in web/src/lib/account.svelte.ts), also without a connection.
const signedOutCookie = "payhop_signed_out"

// signOut is a person's own sign-out, here or in the hub's chain. A session that ran out goes through endSession only.
func (a *App) signOut(w http.ResponseWriter, r *http.Request) {
	a.endSession(w, r)
	http.SetCookie(w, &http.Cookie{Name: signedOutCookie, Value: "1", Path: "/", MaxAge: int(sessionTTL.Seconds()),
		Secure: a.cfg.SecureCookies, SameSite: http.SameSiteLaxMode})
}

func (a *App) endSession(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		_ = a.db.DeleteSession(hashHex(c.Value))
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true,
		Secure: a.cfg.SecureCookies, SameSite: http.SameSiteLaxMode})
}

// ssoLogout is this app's step in the hub's chained logout: end the session
// here, then go on to ?next=, when that is an address of the family.
func (a *App) ssoLogout(w http.ResponseWriter, r *http.Request) {
	a.signOut(w, r)
	next := "/"
	if n := r.URL.Query().Get("next"); a.familyURL(n) {
		next = n
	}
	http.Redirect(w, r, next, http.StatusSeeOther)
}

// familyURL says whether u belongs to this installation: the hub, this app, or an app the hub lists (also one that is
// hidden or off, it may still hold a session). Not "everything below the hub's domain": for hub.example.co.uk
// that would be a guess, and co.uk is everybody's. Only the public family, whose domain is known, goes by the domain.
func (a *App) familyURL(u string) bool {
	if !a.cfg.SSOEnabled() {
		return false
	}
	t, err := url.Parse(u)
	if err != nil || t.User != nil || webOrigin(u) == "" {
		return false
	}
	host := strings.ToLower(t.Hostname())
	if !a.cfg.ownHub() {
		return t.Scheme == "https" && (host == "hel.ink" || strings.HasSuffix(host, ".hel.ink"))
	}
	if h, err := url.Parse(a.cfg.SSOURL); err == nil && isLocalHost(h.Hostname()) && isLocalHost(host) {
		return true // everything on one computer: localhost, 127.0.0.1 and ::1 are the same place
	}
	to := webOrigin(u)
	if to == webOrigin(a.cfg.SSOURL) || to == webOrigin(a.cfg.BaseURL) {
		return true
	}
	for _, app := range a.hubAppsNow() {
		if to == webOrigin(app.URL) {
			return true
		}
	}
	return false
}

func isLocalHost(host string) bool {
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

// webOrigin is scheme, host and port of an http(s) address, written one way; empty when u is not one.
func webOrigin(u string) string {
	p, err := url.Parse(u)
	if err != nil || (p.Scheme != "http" && p.Scheme != "https") || p.Hostname() == "" {
		return ""
	}
	port := p.Port()
	if port == "" {
		port = map[string]string{"http": "80", "https": "443"}[p.Scheme]
	}
	return p.Scheme + "://" + strings.ToLower(p.Hostname()) + ":" + port
}

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) > n {
		// cut on a character boundary, never in the middle of a UTF-8 sequence
		return strings.ToValidUTF8(s[:n], "")
	}
	return s
}

// authFail sends the visitor back to the app with a short code; the app shows
// the message in the visitor's language (auth.err_* in web/src/lib/i18n).
func (a *App) authFail(w http.ResponseWriter, r *http.Request, code string) {
	http.SetCookie(w, &http.Cookie{Name: ssoCookie, Path: "/auth/", MaxAge: -1})
	http.Redirect(w, r, "/?auth="+code, http.StatusSeeOther)
}
