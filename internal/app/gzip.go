package app

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The browser app's own files go out compressed, also without nginx in front: the script is a third of its size then,
// which a slow phone notices. Only these public files: never an answer of the API (one that holds a secret next to text
// from outside can give the secret away by its length), and not the pages, which are small and go out without Vary.

// packed keeps the compressed files; each is made when it is first asked for.
type packed struct {
	mu    sync.Mutex
	files map[string]packedFile
}

type packedFile struct {
	at   time.Time
	size int64
	body []byte
}

// textFile says whether compressing helps: pictures and fonts are compressed already.
func textFile(name string) bool {
	switch path.Ext(name) {
	case ".js", ".mjs", ".css", ".svg", ".json", ".webmanifest", ".txt":
		return true
	}
	return false
}

// takesGzip reads Accept-Encoding: gzip or *, unless it is refused with q=0.
func takesGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, q, _ := strings.Cut(strings.TrimSpace(part), ";")
		if name = strings.ToLower(strings.TrimSpace(name)); name != "gzip" && name != "*" {
			continue
		}
		weight, given := strings.CutPrefix(strings.ReplaceAll(q, " ", ""), "q=")
		if v, err := strconv.ParseFloat(weight, 64); !given || (err == nil && v > 0) {
			return true
		}
		return false
	}
	return false
}

func gzipped(b []byte) []byte {
	var out bytes.Buffer
	z, _ := gzip.NewWriterLevel(&out, gzip.BestCompression)
	_, _ = z.Write(b)
	_ = z.Close()
	return out.Bytes()
}

// get is the compressed file, or nil when it cannot be read.
func (p *packed) get(name string, at time.Time, size int64, f io.Reader) []byte {
	p.mu.Lock()
	defer p.mu.Unlock()
	if c, ok := p.files[name]; ok && c.at.Equal(at) && c.size == size {
		return c.body
	}
	b, err := io.ReadAll(f)
	if err != nil || int64(len(b)) != size {
		return nil
	}
	if p.files == nil {
		p.files = map[string]packedFile{}
	}
	c := packedFile{at: at, size: size, body: gzipped(b)}
	p.files[name] = c
	return c.body
}

// writePacked sends a compressed body.
func writePacked(w http.ResponseWriter, body []byte) {
	h := w.Header()
	h.Set("Content-Encoding", "gzip")
	h.Set("Content-Length", strconv.Itoa(len(body)))
	_, _ = w.Write(body)
}
