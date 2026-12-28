package app

import (
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/navi-crwn/PayHop/internal/db"
	"github.com/navi-crwn/PayHop/web"
)

const siteOrigin = "https://pay.hel.ink"

// builtApp serves the real web/dist, so these tests read the HTML a crawler gets.
func builtApp(t *testing.T) *httptest.Server {
	t.Helper()
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	a, err := New(Config{Version: "test", BaseURL: siteOrigin}, d, web.Dist())
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(a.Handler())
	t.Cleanup(srv.Close)
	return srv
}

func fetchPage(t *testing.T, url string) (http.Header, string) {
	t.Helper()
	res, err := noRedirect().Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.Header, string(b)
}

func one(t *testing.T, path, what, body string, re *regexp.Regexp) string {
	t.Helper()
	m := re.FindAllStringSubmatch(body, -1)
	if len(m) != 1 {
		t.Errorf("%s: %d %s, want 1", path, len(m), what)
		return ""
	}
	return m[0][len(m[0])-1]
}

func sitemapRoutes() []string {
	var out []string
	for _, p := range publicPages {
		out = append(out, p.Path)
	}
	return out
}

func TestPublicPagesAreReadableWithoutScripts(t *testing.T) {
	srv := builtApp(t)
	titles := map[string]string{}
	for _, path := range sitemapRoutes() {
		h, body := fetchPage(t, srv.URL+path+"?utm_source=x")
		if h.Get("X-Robots-Tag") != "" {
			t.Errorf("%s: a public page says %q", path, h.Get("X-Robots-Tag"))
		}
		one(t, path, "h1", body, regexp.MustCompile(`<h1[ >]`))
		if got := one(t, path, "canonical", body, regexp.MustCompile(`<link rel="canonical" href="([^"]*)">`)); got != siteOrigin+path {
			t.Errorf("%s: canonical %q", path, got)
		}
		if got := one(t, path, "og:url", body, regexp.MustCompile(`<meta property="og:url" content="([^"]*)">`)); got != siteOrigin+path {
			t.Errorf("%s: og:url %q", path, got)
		}
		if one(t, path, "description", body, regexp.MustCompile(`<meta name="description" content="([^"]+)">`)) == "" {
			t.Errorf("%s: no description", path)
		}
		title := one(t, path, "title", body, regexp.MustCompile(`<title>([^<]+)</title>`))
		if other, dup := titles[title]; dup || title == "" {
			t.Errorf("%s: title %q is also the title of %s", path, title, other)
		}
		titles[title] = path
		if n := strings.Count(body, `rel="alternate" hreflang=`); n != 10 {
			t.Errorf("%s: %d hreflang links, want 10 (nine languages and x-default)", path, n)
		}
	}
	for _, p := range publicPages {
		_, body := fetchPage(t, srv.URL+p.Path)
		if !strings.Contains(body, `<div id="root"><header class="top">`) || !strings.Contains(body, `<main class="hop-static">`) {
			t.Errorf("%s: no first view inside the mount node", p.Path)
		}
		for _, o := range publicPages {
			if o.Path != p.Path && !strings.Contains(body, `<a href="`+o.Path+`">`) {
				t.Errorf("%s: no plain link to %s", p.Path, o.Path)
			}
		}
	}
}

// The first view is visible by default (it used to be hidden and shown only with scripts off), it is drawn
// with the app's own classes, its h1 is the app's heading, and the only thing for scripts-off readers is one sentence.
func TestFirstViewIsVisibleAndSaysWhatTheAppSays(t *testing.T) {
	srv := builtApp(t)
	dict := englishStrings()
	tags := regexp.MustCompile(`<[^>]*>`)
	for _, p := range publicPages {
		_, body := fetchPage(t, srv.URL+p.Path)
		if strings.Contains(body, "display:none") || strings.Contains(body, "<noscript><style>") || strings.Contains(body, "<style>.hop-static") {
			t.Errorf("%s: the first view is hidden or restyled by an inline style", p.Path)
		}
		h1 := one(t, p.Path, "h1", body, regexp.MustCompile(`<h1[^>]*>(.*?)</h1>`))
		want := dict[p.H1[0]]
		if p.Path == "/" {
			want = dict["hero.h1"] // the app draws it as h1_pre <em>h1_accent</em>
		}
		if got := strings.Join(strings.Fields(tags.ReplaceAllString(h1, "")), " "); got != strings.Join(strings.Fields(want), " ") {
			t.Errorf("%s: h1 %q, the app's heading is %q", p.Path, got, want)
		}
		if n := strings.Count(body, "<noscript>"); n != 1 {
			t.Errorf("%s: %d noscript blocks, want 1", p.Path, n)
		}
		ns := one(t, p.Path, "noscript", body, regexp.MustCompile(`<noscript>(.*?)</noscript>`))
		if got := strings.TrimSpace(tags.ReplaceAllString(ns, "")); got != dict["nojs.note"] || strings.Count(got, ".") != 1 || !strings.Contains(got, "JavaScript") {
			t.Errorf("%s: noscript says %q, want the one sentence %q", p.Path, got, dict["nojs.note"])
		}
		if strings.Contains(strings.SplitN(body, `<div id="root">`, 2)[1], "<style") {
			t.Errorf("%s: a style block inside the first view", p.Path)
		}
	}
	// the home page draws the hero's pictures; the app's brand.ts names the same two files (tools/seo.test.mjs checks that)
	_, home := fetchPage(t, srv.URL+"/")
	for _, f := range []string{brandStillLight, brandStillDark, brandMark} {
		if !strings.Contains(home, `src="`+f+`"`) {
			t.Errorf("home: no %s in the first view", f)
		}
	}
}

func TestUnknownRouteGetsTheBareShell(t *testing.T) {
	srv := builtApp(t)
	for _, tc := range []struct {
		path   string
		status int
	}{
		{"/no-such-page", 404}, {"/generate/extra", 404}, // an address the app does not own: a real 404
		{"/dashboard", 200}, // the private app route: the shell, served normally
		{"/account", 200},   // its old address (old bookmarks): the same shell, the app shows /dashboard
	} {
		res, err := noRedirect().Get(srv.URL + tc.path)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(res.Body)
		res.Body.Close()
		body := string(b)
		if res.StatusCode != tc.status {
			t.Errorf("%s: status %d, want %d", tc.path, res.StatusCode, tc.status)
		}
		if !strings.Contains(body, `<div id="root"></div>`) || strings.Contains(body, "hop-static") {
			t.Errorf("%s: should be the bare shell", tc.path)
		}
		if h := res.Header; h.Get("X-Robots-Tag") != "noindex" {
			t.Errorf("%s: X-Robots-Tag %q", tc.path, h.Get("X-Robots-Tag"))
		}
	}
}

// An invented address must not look like a page (a soft 404): the status says
// 404, while every address the app owns — the public pages, /account, the
// service worker — keeps answering 200.
func TestUnknownAddressIsARealNotFoundAndOwnedAddressesStay200(t *testing.T) {
	srv := builtApp(t)
	status := func(path string) (int, http.Header) {
		t.Helper()
		res, err := noRedirect().Get(srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode, res.Header
	}
	for _, path := range []string{"/tidak-ada-xyz", "/alamat/karangan", "/generate/extra"} {
		if code, _ := status(path); code != 404 {
			t.Errorf("%s: status %d, want 404", path, code)
		}
	}
	for _, path := range []string{"/", "/generate", "/split", "/changelog", "/terms", "/privacy", "/dashboard", "/account"} {
		if code, _ := status(path); code != 200 {
			t.Errorf("%s: status %d, want 200", path, code)
		}
	}
	code, h := status("/sw.js")
	if code != 200 {
		t.Errorf("/sw.js: status %d, want 200", code)
	}
	if ct := h.Get("Content-Type"); !strings.HasPrefix(ct, "text/javascript") {
		t.Errorf("/sw.js: Content-Type %q, want text/javascript", ct)
	}
}

func TestPublicPagesUseTheAppsOwnWords(t *testing.T) {
	dict := englishStrings()
	for _, p := range publicPages {
		keys := append([]string{p.Title, p.Lead, p.Nav, "nojs.note", "nav.main", "nav.generate", "nav.split", "legal.updated"}, p.H1...)
		if p.Kind == "home" {
			keys = append(keys, "hero.h1_pre", "hero.h1_accent", "hero.cta_qr", "hero.cta_split", "hero.proof", "hero.h1", "home.sample_pre", "home.sample_link")
		}
		for _, o := range []string{p.Desc, p.ListTitle} {
			if o != "" {
				keys = append(keys, o)
			}
		}
		for _, it := range p.Items {
			keys = append(keys, it.Text)
			if it.Head != "" {
				keys = append(keys, it.Head)
			}
		}
		for _, k := range keys {
			if strings.TrimSpace(dict[k]) == "" {
				t.Errorf("%s: %q is not in the English dictionary", p.Path, k)
			}
		}
	}
}

func TestHomeDescribesTheAppAsData(t *testing.T) {
	srv := builtApp(t)
	re := regexp.MustCompile(`<script type="application/ld\+json">(.*?)</script>`)
	h, body := fetchPage(t, srv.URL+"/")
	var v struct {
		Context   string `json:"@context"`
		Type      string `json:"@type"`
		Name      string `json:"name"`
		URL       string `json:"url"`
		Desc      string `json:"description"`
		Category  string `json:"applicationCategory"`
		OS        string `json:"operatingSystem"`
		Offers    struct{ Price string }
		Publisher struct {
			Type string `json:"@type"`
			Name string
			URL  string
		}
	}
	if err := json.Unmarshal([]byte(one(t, "/", "data block", body, re)), &v); err != nil {
		t.Fatal(err)
	}
	if v.Context != "https://schema.org" || v.Type != "WebApplication" || v.Name == "" || v.URL != siteOrigin+"/" || v.Desc == "" ||
		v.Category != appCategory || v.OS != "Any" || v.Offers.Price != "0" ||
		v.Publisher.Type != "Organization" || v.Publisher.Name != "HEL.ink" || v.Publisher.URL != "https://hel.ink" {
		t.Errorf("data block: %+v", v)
	}
	// a data block is not a script: the CSP still allows scripts from this origin only
	if csp := h.Get("Content-Security-Policy"); !strings.Contains(csp, "script-src 'self'") || strings.Contains(strings.SplitN(strings.SplitN(csp, "script-src", 2)[1], ";", 2)[0], "unsafe-inline") {
		t.Errorf("CSP %q", csp)
	}
	if strings.Count(body, "<script") != strings.Count(body, "<script type=\"module\"")+strings.Count(body, "<script src=")+1 {
		t.Errorf("an inline script besides the data block: %s", body)
	}
	if _, other := fetchPage(t, srv.URL+publicPages[1].Path); re.MatchString(other) {
		t.Errorf("%s repeats the home page's data block", publicPages[1].Path)
	}
}

func TestPrivateAndUnknownRoutesAreNotIndexed(t *testing.T) {
	srv := builtApp(t)
	paths := []string{"/no-such-page"}
	for _, pre := range privatePrefixes {
		paths = append(paths, pre+"x")
	}
	paths = append(paths, strings.TrimSuffix(privatePrefixes[len(privatePrefixes)-1], "/"))
	for _, path := range paths {
		if h, _ := fetchPage(t, srv.URL+path); h.Get("X-Robots-Tag") != "noindex" {
			t.Errorf("%s: X-Robots-Tag %q, want noindex", path, h.Get("X-Robots-Tag"))
		}
	}
}

func TestSitemapListsEveryPublicPageAndNothingElse(t *testing.T) {
	_, b0 := fetchPage(t, builtApp(t).URL+"/sitemap.xml")
	b := []byte(b0)
	var got, want []string
	for _, m := range regexp.MustCompile(`<url><loc>([^<]+)</loc>`).FindAllStringSubmatch(string(b), -1) {
		got = append(got, m[1])
	}
	for _, r := range sitemapRoutes() {
		want = append(want, siteOrigin+r)
	}
	sort.Strings(got)
	sort.Strings(want)
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Errorf("sitemap.xml lists %v, want %v", got, want)
	}
	robots, err := fs.ReadFile(web.Dist(), "robots.txt")
	if err != nil {
		t.Fatal(err)
	}
	for _, pre := range privatePrefixes {
		if !regexp.MustCompile(`(?m)^Disallow: ` + regexp.QuoteMeta(pre) + `$`).Match(robots) {
			t.Errorf("robots.txt does not keep crawlers out of %s", pre)
		}
	}
}

// The server picks the language of a public page by ?lang= alone: one address, one page, one language, so the
// answer can stay Cache-Control: no-cache without Vary (KONTRAK-SEO-BAHASA rule 6.5). The cookie and
// Accept-Language never change the page; if one ever does, the page needs Vary (rule 6.2) and this test fails.
func TestOnlyTheLangParameterChangesAPublicPage(t *testing.T) {
	srv := builtApp(t)
	get := func(path, cookie, accept string) (http.Header, string) {
		t.Helper()
		req, err := http.NewRequest("GET", srv.URL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		if accept != "" {
			req.Header.Set("Accept-Language", accept)
		}
		res, err := noRedirect().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.Header, string(b)
	}
	for _, p := range []string{"/", "/generate", "/split", "/changelog", "/terms", "/privacy"} {
		h, plain := get(p, "", "")
		if cc := h.Get("Cache-Control"); !strings.Contains(cc, "no-cache") || h.Get("Vary") != "" {
			t.Errorf("%s: Cache-Control %q Vary %q, want no-cache and no Vary", p, cc, h.Get("Vary"))
		}
		for name, v := range map[string][3]string{"Cookie hop_lang=id": {p, "hop_lang=id", ""}, "Accept-Language: id": {p, "", "id"}, "?lang=xx (unsupported)": {p + "?lang=xx", "", ""}, "?lang=en": {p + "?lang=en", "", ""}} {
			if _, body := get(v[0], v[1], v[2]); body != plain && name != "?lang=en" {
				t.Errorf("%s with %s: the body differs from the plain request", p, name)
			}
		}
		if _, id := get(p+"?lang=id", "", ""); id == plain {
			t.Errorf("%s?lang=id is the same page as the English one", p)
		}
		if _, id := get(p+"?lang=id", "hop_lang=de", "fr"); id == plain || !strings.Contains(id, `<html lang="id">`) {
			t.Errorf("%s?lang=id must win over the cookie and the header", p)
		}
	}
}
