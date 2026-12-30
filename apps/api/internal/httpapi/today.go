package httpapi

import (
	"net/http"
	"sync"
	"time"

	"nowment/api/internal/readmodels"
)

const TimeZoneHeader = "X-Nowment-Time-Zone"

var zones sync.Map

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
