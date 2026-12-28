package app

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"slices"
	"time"

	"github.com/navi-crwn/PayHop/internal/db"
	"github.com/navi-crwn/PayHop/internal/hop"
)

// The HOP App Protocol v1 (same wire format as NoteHop and PixelHop): Imperium
// reads health, manifest, stats and users here, and the hub pushes account
// events. Every call is signed with this app's registry secret by one of the
// apps in PAYHOP_HOP_CLIENTS. There is no content to moderate and none is shown
// here: a guest never writes to the server, and what an account saves (payment
// methods, bills) is sealed, private to that account and only ever counted
// (stats), so the manifest lists no content types.

const hopMaxBody = 1 << 20

type hopHandler func(w http.ResponseWriter, r *http.Request, body []byte)

func (a *App) hopRoutes(m *http.ServeMux) {
	m.HandleFunc("GET /hop/health", a.hop(a.hopHealth))
	m.HandleFunc("GET /hop/manifest", a.hop(a.hopManifest))
	m.HandleFunc("GET /hop/stats", a.hop(a.hopStats))
	m.HandleFunc("GET /hop/users/{sub}", a.hop(a.hopUser))
	m.HandleFunc("POST /hop/users/{sub}/actions", a.hop(a.hopUserAction))
	m.HandleFunc("POST /hop/events", a.hop(a.hopEvent))
	m.HandleFunc("/hop/", a.hop(func(w http.ResponseWriter, r *http.Request, _ []byte) {
		hopFail(w, http.StatusNotFound, "not_found", "no such endpoint")
	}))
}

// hop checks the signature before anything else runs: 404 not_configured
// while sign-in is off, 401 for a bad, stale or replayed signature.
func (a *App) hop(fn hopHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !a.cfg.SSOEnabled() {
			hopFail(w, http.StatusNotFound, "not_configured", "single sign-on is not configured on this server")
			return
		}
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, hopMaxBody))
		if err != nil {
			hopFail(w, http.StatusRequestEntityTooLarge, "too_large", "the request body is too large")
			return
		}
		app := r.Header.Get("X-HOP-App")
		if !slices.Contains(a.cfg.HopClients, app) {
			hopFail(w, http.StatusUnauthorized, "bad_signature", "unknown calling app")
			return
		}
		if err := a.nonces.Verify(r, body, app, []string{a.cfg.SSOSecret}, hop.MaxAge); err != nil {
			hopFail(w, http.StatusUnauthorized, err.Error(), "the request signature was refused")
			return
		}
		fn(w, r, body)
	}
}

func hopOK(w http.ResponseWriter, data any) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "data": data})
}

func hopFail(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]any{"ok": false, "error": code, "message": msg})
}

func hopServerErr(w http.ResponseWriter, what string, err error) {
	log.Printf("hop %s: %v", what, err)
	hopFail(w, http.StatusInternalServerError, "server_error", "something went wrong on the server")
}

func iso(t int64) any {
	if t == 0 {
		return nil
	}
	return time.Unix(t, 0).UTC().Format(time.RFC3339)
}

func (a *App) hopHealth(w http.ResponseWriter, r *http.Request, _ []byte) {
	dbState := "ok"
	checks := []map[string]any{{"name": "db", "ok": true, "detail": "sqlite"}}
	if err := a.db.Ping(); err != nil {
		dbState = "error"
		checks[0] = map[string]any{"name": "db", "ok": false, "detail": err.Error()}
	}
	checks = append(checks,
		map[string]any{"name": "sso", "ok": true, "detail": a.cfg.SSOURL},
		map[string]any{"name": "app", "ok": true, "detail": "guests: browser-only, nothing uploaded; accounts: saved items sealed, never listed here"})
	storage := "none"
	if a.cfg.Vault.On() {
		storage = "encrypted"
	}
	hopOK(w, map[string]any{
		"app": "payhop", "version": a.cfg.Version, "uptime_s": int64(time.Since(a.started).Seconds()),
		"db": dbState, "storage": storage, "sso": "ok", "checks": checks,
	})
}

func (a *App) hopManifest(w http.ResponseWriter, r *http.Request, _ []byte) {
	hopOK(w, map[string]any{
		"app": "payhop", "name": "PayHop", "icon": "qr", "base_url": a.cfg.BaseURL,
		"capabilities":  []string{"admin_api", "events", "zero_knowledge"},
		"content_types": []any{},
		"actions":       map[string]any{"user": userActions},
	})
}

func (a *App) hopStats(w http.ResponseWriter, r *http.Request, _ []byte) {
	s, err := a.db.Stats()
	if err != nil {
		hopServerErr(w, "stats", err)
		return
	}
	hopOK(w, map[string]any{"app": "payhop", "totals": s})
}

func (a *App) hopUser(w http.ResponseWriter, r *http.Request, _ []byte) {
	u, err := a.db.UserBySub(r.PathValue("sub"))
	if errors.Is(err, db.ErrNotFound) {
		hopFail(w, http.StatusNotFound, "not_found", "this account never signed in here")
		return
	}
	if err != nil {
		hopServerErr(w, "user", err)
		return
	}
	hopOK(w, map[string]any{"sub": u.Sub, "id": u.ID, "name": u.Name, "email": u.Email, "status": u.Status,
		"created_at": iso(u.CreatedAt), "last_seen_at": iso(u.SeenAt), "content": map[string]int{}})
}

// userActions lists what the manifest advertises; hopUserAction answers every one.
var userActions = []string{"revoke_sessions"}

// hopUserAction runs one admin action on an account: {"action": "...", "reason": "..."}.
// It sits behind a.hop, so a bad, stale, replayed or foreign-app signature never gets here.
// An unknown account is 404 and an unknown or missing action is 400; neither changes anything.
func (a *App) hopUserAction(w http.ResponseWriter, r *http.Request, body []byte) {
	var q struct {
		Action string `json:"action"`
		Reason string `json:"reason"`
	}
	if err := json.Unmarshal(body, &q); err != nil || !slices.Contains(userActions, q.Action) {
		hopFail(w, http.StatusBadRequest, "unknown_action", "that action does not exist for users")
		return
	}
	sub := r.PathValue("sub")
	u, err := a.db.UserBySub(sub)
	if errors.Is(err, db.ErrNotFound) {
		hopFail(w, http.StatusNotFound, "not_found", "this account never signed in here")
		return
	}
	if err != nil {
		hopServerErr(w, "user", err)
		return
	}
	n, err := a.db.DeleteSessions(sub) // the same call the hub's session.revoked event makes
	if err != nil {
		hopServerErr(w, "user action "+q.Action, err)
		return
	}
	log.Printf("hop action %s user=%d sessions=%d", q.Action, u.ID, n) // internal id only: no name, e-mail or reason
	hopOK(w, map[string]any{"sub": sub, "revoked": true, "sessions": n})
}

// ---------- account events from the hub ----------

type hopProfile struct {
	Sub         string `json:"sub"`
	HopID       string `json:"hop_id"`
	Name        string `json:"name"`
	DisplayName string `json:"display_name"`
	Email       string `json:"email"`
	Status      string `json:"status"`
}

func (p hopProfile) id() string {
	if p.Sub != "" {
		return p.Sub
	}
	return p.HopID
}

type hopEventBody struct {
	ID   string          `json:"id"`
	Type string          `json:"type"`
	At   string          `json:"at"`
	Data json.RawMessage `json:"data"`
}

func (a *App) hopEvent(w http.ResponseWriter, r *http.Request, body []byte) {
	var e hopEventBody
	if err := json.Unmarshal(body, &e); err != nil || e.ID == "" || e.Type == "" {
		hopFail(w, http.StatusBadRequest, "bad_request", "an event needs an id and a type")
		return
	}
	var res map[string]any
	first, err := a.db.ApplyEvent(e.ID, func(t *db.Tx) (err error) {
		res, err = applyEvent(t, e)
		return err
	})
	if errors.Is(err, db.ErrNotFound) {
		hopOK(w, map[string]any{"ignored": true, "reason": "no such account here"})
		return
	}
	if err != nil {
		hopServerErr(w, "event "+e.Type, err) // nothing was stored, so the hub's retry gets another go
		return
	}
	if !first {
		hopOK(w, map[string]any{"duplicate": true})
		return
	}
	hopOK(w, res)
}

// sentAt is when the hub made the event, in Unix seconds; 0 when it does not say.
func (e hopEventBody) sentAt() int64 {
	t, err := time.Parse(time.RFC3339, e.At)
	if err != nil {
		return 0
	}
	return max(t.Unix(), 0)
}

// applyEvent makes the change an event asks for. Events can arrive late and out of order (the hub tries again for
// hours), so an account.status or profile.updated older than what is already here changes nothing. The status comes
// from account.status and from sign-in tickets only: the one inside profile.updated may be from before a suspension.
func applyEvent(t *db.Tx, e hopEventBody) (map[string]any, error) {
	var d struct {
		hopProfile
		Profile *hopProfile `json:"profile"`
	}
	_ = json.Unmarshal(e.Data, &d)
	p := d.hopProfile
	if d.Profile != nil {
		p = *d.Profile
	}
	sub := p.id()
	older := map[string]any{"ignored": true, "reason": "something newer is already here"}
	switch e.Type {
	case "profile.updated":
		name := p.DisplayName
		if name == "" {
			name = p.Name
		}
		ok, err := t.UpdateProfile(sub, clip(p.Email, 254), clip(name, 80), e.sentAt())
		if err == nil && !ok {
			return older, nil
		}
		return map[string]any{"sub": sub, "updated": true}, err
	case "account.status":
		if p.Status == "" {
			return map[string]any{"ignored": true, "reason": "no status in the event"}, nil
		}
		status := db.StatusActive
		if p.Status != db.StatusActive {
			status = db.StatusSuspended
		}
		ok, err := t.SetStatus(sub, status, e.sentAt())
		if err == nil && !ok {
			return older, nil
		}
		return map[string]any{"sub": sub, "status": status}, err
	case "account.deleted":
		return map[string]any{"sub": sub, "deleted": true}, t.DeleteUser(sub)
	case "session.revoked":
		n, err := t.DeleteSessions(sub)
		return map[string]any{"sub": sub, "revoked": true, "sessions": n}, err
	case "app.secret_rotated":
		// The secret comes from the environment here; nothing to do but acknowledge.
		return map[string]any{"noted": true}, nil
	}
	return map[string]any{"ignored": true, "reason": "unknown event type"}, nil
}
