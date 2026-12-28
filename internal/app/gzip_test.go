package app

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"strconv"
	"testing"
	"testing/fstest"
)

// The files of the browser app go out compressed to a browser that takes it, and whole to everybody else.
func TestFilesAreSentCompressed(t *testing.T) {
	a, srv := newTestApp(t, true)
	script := bytes.Repeat([]byte("const total = people.length;\n"), 4000)
	a.static.(fstest.MapFS)["assets/big-abc123.js"] = &fstest.MapFile{Data: script}
	ask := func(method, path string, head map[string]string) (*http.Response, []byte) {
		t.Helper()
		req, _ := http.NewRequest(method, srv.URL+path, nil)
		req.Header.Set("Accept-Encoding", "identity") // else the client asks for gzip and unpacks it by itself
		for k, v := range head {
			req.Header.Set(k, v)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res, b
	}
	for i := 0; i < 2; i++ { // the second one comes from memory
		res, body := ask("GET", "/assets/big-abc123.js", map[string]string{"Accept-Encoding": "br;q=1.0, gzip;q=0.8, *;q=0.1"})
		if res.Header.Get("Content-Encoding") != "gzip" || res.Header.Get("Vary") != "Accept-Encoding" || res.Header.Get("Content-Length") != strconv.Itoa(len(body)) || len(body) > len(script)/10 {
			t.Fatalf("%v, %d bytes", res.Header, len(body))
		}
		if ct := res.Header.Get("Content-Type"); ct != "text/javascript; charset=utf-8" || res.Header.Get("Cache-Control") != "public, max-age=31536000, immutable" || res.Header.Get("Content-Security-Policy") == "" {
			t.Fatalf("the other headers stay: %v", res.Header)
		}
		z, err := gzip.NewReader(bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if got, err := io.ReadAll(z); err != nil || !bytes.Equal(got, script) {
			t.Fatalf("another file came out: %d bytes, %v", len(got), err)
		}
	}
	for _, enc := range []string{"identity", "gzip;q=0", "gzip; q=0.0, br", "br", "x-gzip"} {
		if res, body := ask("GET", "/assets/big-abc123.js", map[string]string{"Accept-Encoding": enc}); res.Header.Get("Content-Encoding") != "" || !bytes.Equal(body, script) || res.Header.Get("Vary") != "Accept-Encoding" {
			t.Errorf("%s: %v, %d bytes", enc, res.Header, len(body))
		}
	}
	if res, body := ask("HEAD", "/assets/big-abc123.js", map[string]string{"Accept-Encoding": "gzip"}); res.StatusCode != 200 || res.Header.Get("Content-Encoding") != "gzip" || len(body) != 0 {
		t.Errorf("HEAD: %d %v", res.StatusCode, res.Header)
	}
	if res, body := ask("GET", "/assets/big-abc123.js", map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-4"}); res.StatusCode != 206 || string(body) != "const" {
		t.Errorf("a part of the file: %d %q", res.StatusCode, body)
	}
	for _, p := range []string{"/", "/fonts/a.woff2", "/api/v1/me", "/missing.js"} {
		if res, _ := ask("GET", p, map[string]string{"Accept-Encoding": "gzip"}); res.Header.Get("Content-Encoding") != "" {
			t.Errorf("%s must not be compressed", p)
		}
	}
}
