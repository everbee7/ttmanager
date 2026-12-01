package store

import (
	"database/sql"
	"net/url"
)

// Open opens the app database. Every pooled connection gets a busy timeout, so
// a write that overlaps another query waits briefly instead of failing with
// "database is locked". Several things write in the background (work log,
// reminders, settings) while the UI reads, so overlaps are normal.
func Open(path string) (*sql.DB, error) {
	query := url.Values{}
	query.Add("_pragma", "busy_timeout(5000)")
	return sql.Open("sqlite", path+"?"+query.Encode())
}
