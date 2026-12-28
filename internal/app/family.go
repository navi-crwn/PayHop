package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/navi-crwn/PayHop/internal/hop"
)

// On a hub of your own, the HOP family lists (footer, sidebar, app picker, home page) show the apps that hub
// really has, at the addresses it gives for them, never the public hel.ink apps. The list is the hub's registry
// (GET {hub}/api/hop/apps, signed as this app), read by the server in the background and kept five minutes; a hub
// that is slow or down never holds up a page. The browser never asks the hub itself (CSP connect-src 'self'):
// /api/v1/me hands it the list. On the public family nothing is asked: the browser app ships that list.

const (
	famRegTTL     = 5 * time.Minute
	famRegRetry   = time.Minute
	famRegTimeout = 2 * time.Second
	famRegMaxBody = 256 << 10
)

// hubApp is one row of the hub's app registry.
type hubApp struct {
	Slug   string `json:"slug"`
	URL    string `json:"url"`
	Status string `json:"status"`
	Hidden bool   `json:"hidden"`
}

// familyLink is what the browser gets: the name and the mark of the app are its own.
type familyLink struct {
	Slug string `json:"slug"`
	URL  string `json:"url"`
}

type famRegCache struct {
	mu         sync.Mutex
	apps       []hubApp // the last good answer
	freshUntil time.Time
	retryAfter time.Time
	busy       bool
}

// ownHub says whether this PayHop belongs to a hub other than the public one.
func (c Config) ownHub() bool {
	if !c.SSOEnabled() {
		return false
	}
	u, err := url.Parse(c.SSOURL)
	return err == nil && !strings.EqualFold(u.Hostname(), "hub.hel.ink") && !strings.EqualFold(u.Hostname(), "hel.ink")
}

// hubApps is the hub's registry as last read; an expired copy starts one refresh in the background.
func (a *App) hubApps() []hubApp {
	c := &a.famReg
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if now.After(c.freshUntil) && now.After(c.retryAfter) && !c.busy {
		c.busy = true
		go a.refreshHubApps(a.cfg.SSOURL, a.cfg.SSOClient, a.cfg.SSOSecret)
	}
	return c.apps
}

// hubAppsNow is hubApps for a caller that needs the answer: with nothing read yet it asks the hub and waits, at most
// famRegTimeout, and not again within famRegRetry when the hub is down.
func (a *App) hubAppsNow() []hubApp {
	c := &a.famReg
	c.mu.Lock()
	now := time.Now()
	ask := c.apps == nil && !c.busy && now.After(c.freshUntil) && now.After(c.retryAfter)
	if ask {
		c.busy = true
	}
	c.mu.Unlock()
	if ask {
		a.refreshHubApps(a.cfg.SSOURL, a.cfg.SSOClient, a.cfg.SSOSecret)
	}
	return a.hubApps()
}

func (a *App) refreshHubApps(base, client, secret string) {
	apps, err := fetchHubApps(base, client, secret)
	c := &a.famReg
	c.mu.Lock()
	defer c.mu.Unlock()
	c.busy = false
	if err != nil {
		c.retryAfter = time.Now().Add(famRegRetry)
		return
	}
	c.apps, c.freshUntil = apps, time.Now().Add(famRegTTL)
}

func fetchHubApps(base, client, secret string) ([]hubApp, error) {
	ctx, cancel := context.WithTimeout(context.Background(), famRegTimeout)
	defer cancel()
	const path = "/api/hop/apps"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(base, "/")+path, nil)
	if err != nil {
		return nil, err
	}
	for k, v := range hop.Headers(client, secret, "system", http.MethodGet, path, nil) {
		req.Header[k] = v
	}
	req.Header.Set("Accept", "application/json")
	hc := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := hc.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, http.ErrNotSupported
	}
	var doc struct {
		Data []hubApp `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, famRegMaxBody)).Decode(&doc); err != nil {
		return nil, err
	}
	return doc.Data, nil
}

// family is the HOP family of this installation's own hub: the hub itself, then every other app it lists as
// active and not hidden. nil on the public family and without a hub: the browser app then uses its own list.
func (a *App) family() []familyLink {
	if !a.cfg.ownHub() {
		return nil
	}
	out := []familyLink{{Slug: "hub", URL: strings.TrimRight(a.cfg.SSOURL, "/")}}
	for _, r := range a.hubApps() {
		if r.Hidden || (r.Status != "" && r.Status != "active") || r.Slug == "hub" || r.Slug == "payhop" {
			continue
		}
		if u := strings.TrimRight(r.URL, "/"); strings.HasPrefix(u, "https://") || strings.HasPrefix(u, "http://") {
			out = append(out, familyLink{Slug: r.Slug, URL: u})
		}
	}
	return out
}

// WarmFamily starts the first read of the hub's registry at start-up, so the first visitor already gets the
// whole family list (main calls it; tests do not, so they never ask a real hub).
func (a *App) WarmFamily() { _ = a.family() }
