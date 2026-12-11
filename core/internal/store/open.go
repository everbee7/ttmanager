package store

import (
	"database/sql"
	"net/url"
)

// Open opens the app database. Every pooled connection gets a busy timeout, so
// a write that overlaps another query waits briefly instead of failing with
// "database is locked". Several things write in the background (work log,
// reminders, settings) while the UI reads, so overlaps are normal.
//
// SQLite does not hand the lock out in turn: with several writers at once on a
// slow disk, one of them can be passed over for many seconds. The wait is long
// enough that this ends in a slow answer, never in a lost write.
func Open(path string) (*sql.DB, error) {
	query := url.Values{}
	query.Add("_pragma", "busy_timeout(30000)")
	return sql.Open("sqlite", path+"?"+query.Encode())
}
