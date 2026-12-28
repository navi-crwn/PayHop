package app

import (
	"sync"
	"time"
)

// How many changes to saved methods and bills one account may make: saving and deleting count together, whatever
// browser they come from. Far more than a person needs, and enough to stop a script. A request over the limit is
// not run. The counts live in memory, which is enough for one process; a restart starts them again.
const (
	WritesPerMinute = 30
	WritesPerHour   = 300
)

type writeLimit struct {
	perMinute, perHour int
	now                func() time.Time // replaced in tests
	mu                 sync.Mutex
	m                  map[string][]time.Time // account (hub id) -> the changes of the last hour, oldest first
	swept              time.Time
}

func newWriteLimit() *writeLimit {
	return &writeLimit{perMinute: WritesPerMinute, perHour: WritesPerHour, now: time.Now, m: map[string][]time.Time{}}
}

// take counts one change for the account and returns 0, or, over a limit, how many seconds to wait (at least 1).
func (l *writeLimit) take(account string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if now.Sub(l.swept) > time.Hour { // forget accounts that changed nothing for an hour
		for k, ts := range l.m {
			if now.Sub(ts[len(ts)-1]) >= time.Hour {
				delete(l.m, k)
			}
		}
		l.swept = now
	}
	ts := l.m[account]
	for len(ts) > 0 && now.Sub(ts[0]) >= time.Hour {
		ts = ts[1:]
	}
	wait := time.Duration(0)
	over := func(limit int, window time.Duration) {
		if n := len(ts); n >= limit {
			wait = max(wait, window-now.Sub(ts[n-limit])) // when the oldest one that counts leaves the window
		}
	}
	over(l.perMinute, time.Minute)
	over(l.perHour, time.Hour)
	if wait > 0 {
		return int((wait + time.Second - 1) / time.Second)
	}
	l.m[account] = append(ts, now)
	return 0
}
