package app

import (
	"bytes"
	"io/fs"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
)

/*
The address search engines and link previews are given. index.html and robots.txt are built once, with the address of
the public site in them; every installation has its own, in PAYHOP_BASE_URL. That one goes into the canonical, og:url,
og:image, the language alternates, the data block, sitemap.xml and robots.txt.

An installation without a public address (the setting is empty, or names localhost, a private network or a host name
that only works at home) gives none: the tags and the Sitemap line are left out and sitemap.xml answers 404. The
pages stay the same otherwise.
*/

// localNames are the endings of host names that no public name server knows.
var localNames = []string{".localhost", ".local", ".lan", ".internal", ".home.arpa", ".test", ".invalid"}

// publicOrigin is the base address when people outside can open it, "" otherwise.
func publicOrigin(base string) string {
	base = strings.TrimRight(base, "/")
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || strings.ContainsAny(base, "\"'<>&?# ") {
		return ""
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if ip, err := netip.ParseAddr(host); err == nil {
		if ip = ip.Unmap(); !ip.IsGlobalUnicast() || ip.IsPrivate() {
			return ""
		}
	} else {
		if !strings.Contains(host, ".") {
			return ""
		}
		for _, end := range localNames {
			if strings.HasSuffix(host, end) {
				return ""
			}
		}
	}
	return base
}

var addressTagRe = regexp.MustCompile(`<(?:link rel="canonical"|meta property="og:(?:url|image)(?::[a-z]+)?") [^>]*>\n?`)

// withOrigin is index.html with the address of this installation in place of the one it was built with, or without
// the tags that need an address when there is no public one.
func withOrigin(index []byte, origin string) []byte {
	built := originOf(index)
	if built == "" || built == origin {
		return index
	}
	if origin == "" {
		return addressTagRe.ReplaceAllLiteral(index, nil)
	}
	return addressTagRe.ReplaceAllFunc(index, func(tag []byte) []byte {
		return bytes.Replace(tag, []byte(`="`+built+`/`), []byte(`="`+origin+`/`), 1)
	})
}

var sitemapLineRe = regexp.MustCompile(`(?m)\n*^Sitemap: .*$`)

// robotsFor is robots.txt with this installation's sitemap address, or without that line when there is no public one;
// nil when the site has no robots.txt.
func robotsFor(static fs.FS, origin string) []byte {
	b, err := fs.ReadFile(static, "robots.txt")
	if err != nil {
		return nil
	}
	if origin == "" {
		return sitemapLineRe.ReplaceAllLiteral(b, nil)
	}
	return sitemapLineRe.ReplaceAllLiteral(b, []byte("\n\nSitemap: "+origin+"/sitemap.xml"))
}
