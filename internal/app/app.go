// Package app is PayHop's server. It is deliberately small: the QR generator
// and the split-bill calculator are the browser app in web/ and run entirely in
// the tab, so the server only hands out those files with the right headers,
// signs people in with HOP ID, and answers the family's signed /hop/* protocol.
// PayHop never moves or processes money.
package app

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/navi-crwn/PayHop/internal/db"
	"github.com/navi-crwn/PayHop/internal/hop"
	"github.com/navi-crwn/PayHop/internal/vault"
)

type Config struct {
	Version       string
	BaseURL       string   // https://pay.hel.ink, no trailing slash
	SSOURL        string   // https://hub.hel.ink; empty turns sign-in and /hop/* off
	SSOSecret     string   // this app's secret in the hub registry (HOP_SSO_SECRET_PAYHOP there)
	SSOClient     string   // the slug the hub knows this app by
	HopClients    []string // apps that may call /hop/* (imperium, helink)
	SecureCookies bool
	Vault         *vault.Vault // nil: saving methods and bills is off, the rest of the app works
}

func (c Config) SSOEnabled() bool { return c.SSOURL != "" && len(c.SSOSecret) >= 32 }

type App struct {
	cfg     Config
	db      *db.DB
	static  fs.FS
	origin  string                       // the public address of this installation, "" when it has none (origin.go)
	index   []byte                       // index.html with that address
	robots  []byte                       // robots.txt with that address
	pages   map[string]map[string][]byte // the shell as each public route is served, per language (pages.go)
	used    usedTickets
	nonces  hop.Nonces
	started time.Time
	hubUp   func() bool // is the hub reachable (cached); replaced in tests
	ann     *annCache   // the family announcement from the hub (announce.go)
	famReg  famRegCache // the apps of this installation's own hub (family.go)
	writes  *writeLimit // changes to saved data per account (writelimit.go)
	packed  packed      // the app's files, compressed (gzip.go)
}

// New builds the handler. static is the built browser app (web/dist).
func New(cfg Config, d *db.DB, static fs.FS) (*App, error) {
	index, err := fs.ReadFile(static, "index.html")
	if err != nil {
		return nil, err
	}
	origin := publicOrigin(cfg.BaseURL)
	built := originOf(index) != ""
	index = withOrigin(index, origin)
	a := &App{cfg: cfg, db: d, static: static, origin: origin, index: index, robots: robotsFor(static, origin), used: usedTickets{m: map[string]int64{}}, started: time.Now()}
	if built { // an index.html that states no address is not the built app: it is served as it is
		a.pages = buildPages(index, origin, dictionaries(), hubForPages(cfg))
	}
	a.hubUp = newHubProbe(cfg.SSOURL).Up
	a.ann = newAnnCache(cfg.SSOURL)
	a.writes = newWriteLimit()
	return a, nil
}

// hubForPages is the hub address the first view of the Privacy page may name: the same one /api/v1/me gives the
// browser app, which is only there when sign-in is on.
func hubForPages(cfg Config) string {
	if cfg.SSOEnabled() {
		return cfg.SSOURL
	}
	return ""
}

func (a *App) Handler() http.Handler {
	m := http.NewServeMux()

	// Plain liveness for nginx and the hub watchdog (registry default /healthz).
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := a.db.Ping(); err != nil {
			http.Error(w, "db", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Write([]byte("ok\n"))
	})

	a.hopRoutes(m)
	a.accountRoutes(m)

	m.HandleFunc("GET /sitemap.xml", a.sitemap)
	m.HandleFunc("GET /api/v1/changelog", a.changelogJSON)
	m.HandleFunc("GET /api/v1/announcement", a.apiAnnouncement)

	m.HandleFunc("GET /auth/sso", a.ssoStart)
	m.HandleFunc("GET /auth/sso/callback", a.ssoCallback)
	m.HandleFunc("GET /auth/sso/logout", a.ssoLogout)
	m.HandleFunc("GET /api/v1/me", a.apiMe)
	m.HandleFunc("POST /api/v1/logout", a.apiLogout)
	m.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
	})

	// Everything else is the browser app: every route without a file extension
	// (/generate, /split, /dashboard, /changelog) gets the app shell; an address
	// the app does not own gets the shell with a 404 status (serveStatic).
	m.HandleFunc("/", a.serveStatic)
	return secure(m)
}

// ---------- the browser app ----------

/*
The CSP: scripts and styles from this origin only, no CDN, no eval, no WebAssembly.
connect-src stays 'self': the session check is same-origin and sign-in is a
navigation, not a fetch. PayHop needs no SharedArrayBuffer, so it sends no
COOP/COEP (unlike FileHop).
*/
const csp = "default-src 'self'; script-src 'self'; worker-src 'self'; " +
	"style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; " +
	"connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

// setAppHeaders is the CSP of the app's own pages (the shell and its files).
func setAppHeaders(h http.Header) {
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Content-Security-Policy", csp)
}

func (a *App) serveStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	h := w.Header()
	setAppHeaders(h)

	if name == "" || name == "index.html" || !strings.Contains(path.Base(name), ".") {
		// The shell, for / and for app routes such as /send; an address the app
		// does not own gets the shell with a 404 status (shell).
		if st, err := fs.Stat(a.static, name); name != "" && name != "index.html" && err == nil && !st.IsDir() {
			// a real file without an extension: fall through to it
		} else {
			h.Set("Content-Type", "text/html; charset=utf-8")
			h.Set("Cache-Control", "no-cache")
			body, status := a.shell(name, pageLang(r.URL.Query().Get("lang")), h)
			if status != http.StatusOK {
				w.WriteHeader(status)
			}
			w.Write(body)
			return
		}
	}
	f, err := a.static.Open(name)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if strings.HasPrefix(name, "assets/") || strings.HasPrefix(name, "hop-assets/") || strings.HasPrefix(name, "fonts/") {
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		h.Set("Cache-Control", "no-cache")
	}
	if strings.HasSuffix(name, ".mjs") {
		h.Set("Content-Type", "text/javascript; charset=utf-8")
	} else if strings.HasSuffix(name, ".webmanifest") {
		h.Set("Content-Type", "application/manifest+json")
	}
	if name == "robots.txt" {
		http.ServeContent(w, r, name, st.ModTime(), bytes.NewReader(a.robots))
		return
	}
	if textFile(name) {
		h.Add("Vary", "Accept-Encoding")
		if ct := mime.TypeByExtension(path.Ext(name)); h.Get("Content-Type") == "" && ct != "" {
			h.Set("Content-Type", ct)
		}
		if h.Get("Content-Type") != "" && r.Header.Get("Range") == "" && takesGzip(r) {
			if body := a.packed.get(name, st.ModTime(), st.Size(), f); body != nil {
				writePacked(w, body)
				return
			}
			if _, err := f.(readSeeker).Seek(0, io.SeekStart); err != nil {
				http.Error(w, "not found", http.StatusNotFound)
				return
			}
		}
	}
	http.ServeContent(w, r, name, st.ModTime(), f.(readSeeker))
}

type readSeeker interface {
	Read([]byte) (int, error)
	Seek(int64, int) (int64, error)
}

// secure adds the headers every answer gets, whatever produced it.
func secure(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
		h.Set("X-Frame-Options", "DENY")
		if privatePath(r.URL.Path) {
			h.Set("X-Robots-Tag", "noindex")
		}
		next.ServeHTTP(w, r)
	})
}

// ---------- small helpers ----------

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("json: %v", err)
	}
}

func randToken(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func hashHex(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}
