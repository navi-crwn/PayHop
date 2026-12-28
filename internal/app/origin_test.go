package app

import (
	"regexp"
	"strings"
	"testing"
)

var anyAddress = regexp.MustCompile(`https?://[^/"<\s]+`)

// siteAddresses are the addresses a page, robots.txt or sitemap.xml gives, without the ones that are not about this
// site: the vocabularies and the maker's own address in the data block.
func siteAddresses(body string) map[string]bool {
	out := map[string]bool{}
	for _, a := range anyAddress.FindAllString(strings.ReplaceAll(body, `"url":"https://hel.ink"`, ""), -1) {
		if a != "https://schema.org" && a != "http://www.sitemaps.org" && a != "http://www.w3.org" {
			out[a] = true
		}
	}
	return out
}

// Everything a search engine or a link preview reads must give the address of this installation (PAYHOP_BASE_URL),
// not the one of the public site that is written in index.html.
func TestPagesGiveTheAddressOfThisInstallation(t *testing.T) {
	const own = "https://pay.example.org"
	srv := builtAppWith(t, Config{Version: "test", BaseURL: own})
	for _, path := range []string{"/", "/generate", "/split?lang=de", "/changelog", "/terms", "/privacy?lang=id", "/dashboard", "/no-such-page", "/sitemap.xml", "/robots.txt", "/manifest.webmanifest"} {
		_, body := fetchPage(t, srv.URL+path)
		got := siteAddresses(body)
		if delete(got, own); len(got) > 0 {
			t.Errorf("%s names %v", path, got)
		}
	}
	_, home := fetchPage(t, srv.URL+"/?lang=de")
	for _, want := range []string{
		`<link rel="canonical" href="` + own + `/?lang=de">`, `<meta property="og:url" content="` + own + `/?lang=de">`,
		`<meta property="og:image" content="` + own + `/og-image.png">`, `hreflang="x-default" href="` + own + `/">`, `"url":"` + own + `/"`,
	} {
		if !strings.Contains(home, want) {
			t.Errorf("home: no %s", want)
		}
	}
	if _, robots := fetchPage(t, srv.URL+"/robots.txt"); !strings.Contains(robots, "\nSitemap: "+own+"/sitemap.xml\n") || !strings.Contains(robots, "Disallow: /account") {
		t.Errorf("robots.txt: %s", robots)
	}
	if _, sm := fetchPage(t, srv.URL+"/sitemap.xml"); !strings.Contains(sm, "<loc>"+own+"/generate</loc>") {
		t.Errorf("sitemap.xml: %s", sm)
	}
}

// Without a public address there is nothing true to say, so the tags are left out. The pages themselves stay whole.
func TestNoAddressIsGivenWithoutAPublicOne(t *testing.T) {
	for _, base := range []string{"", "http://localhost:8105", "http://192.168.1.20:8105"} {
		srv := builtAppWith(t, Config{Version: "test", BaseURL: base})
		for _, path := range []string{"/", "/privacy?lang=de", "/dashboard", "/robots.txt"} {
			_, body := fetchPage(t, srv.URL+path)
			if got := siteAddresses(body); len(got) > 0 {
				t.Errorf("%q %s names %v", base, path, got)
			}
			for _, tag := range []string{"canonical", "og:url", "og:image", "hreflang", "ld+json", "Sitemap:"} {
				if strings.Contains(body, tag) {
					t.Errorf("%q %s still has %s", base, path, tag)
				}
			}
		}
		_, page := fetchPage(t, srv.URL+"/privacy?lang=de")
		if !strings.Contains(page, `<html lang="de">`) || !strings.Contains(page, `<main class="hop-static">`) || !strings.Contains(page, `<meta property="og:title"`) {
			t.Errorf("%q: the page lost more than its address", base)
		}
		res, err := noRedirect().Get(srv.URL + "/sitemap.xml")
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != 404 {
			t.Errorf("%q: sitemap.xml answers %d, want 404", base, res.StatusCode)
		}
	}
}

func TestPublicOrigin(t *testing.T) {
	for in, want := range map[string]string{
		"https://pay.hel.ink": "https://pay.hel.ink", "https://pay.example.org/": "https://pay.example.org", `https://a"b.example`: "", "https://pay.example.org?x": "", "http://pay.example.org:8443": "http://pay.example.org:8443",
		"http://203.0.113.7:8105": "http://203.0.113.7:8105", "": "", "pay.example.org": "", "ftp://pay.example.org": "",
		"http://localhost:8105": "", "http://pay.localhost": "", "http://127.0.0.1:8105": "", "http://[::1]:8105": "", "http://0.0.0.0:8105": "",
		"http://10.0.0.4": "", "http://192.168.1.20:8105": "", "http://[fd00::1]": "", "http://169.254.1.1": "", "http://nas:8105": "", "http://nas.local": "", "http://pay.lan": "", "https://pay.home.arpa": "", "https://pay.test": "",
	} {
		if got := publicOrigin(in); got != want {
			t.Errorf("publicOrigin(%q) = %q, want %q", in, got, want)
		}
	}
}
