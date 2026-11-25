package httpapi

import (
	"net/http"
	"sync"
	"time"

	"daybook/api/internal/readmodels"
)

// TimeZoneHeader carries the browser's IANA time zone, so "today" (goal state, streak, month summary)
// is the user's local date rather than the server's.
const TimeZoneHeader = "X-Daybook-Time-Zone"

// zones caches loaded locations; only valid zone names are stored, so it stays small.
var zones sync.Map

// today returns the request's local date from TimeZoneHeader, or options.Today() when it is absent or invalid.
func (options Options) today(request *http.Request) string {
	name := request.Header.Get(TimeZoneHeader)
	if name == "" {
		return options.Today()
	}
	var zone *time.Location
	if cached, ok := zones.Load(name); ok {
		zone = cached.(*time.Location)
	} else {
		loaded, err := readmodels.TimeZone(name)
		if err != nil {
			return options.Today()
		}
		zones.Store(name, loaded)
		zone = loaded
	}
	now := options.Now
	if now == nil {
		now = time.Now
	}
	return now().In(zone).Format(time.DateOnly)
}
