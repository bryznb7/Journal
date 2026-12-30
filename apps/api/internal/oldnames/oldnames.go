package oldnames

import "net/http"

const (
	oldCookie = "daybook_session"
	newCookie = "nowment_session"
)

var newHeaders = map[string]string{
	"X-Daybook-Contract":  "X-Nowment-Contract",
	"X-Daybook-Time-Zone": "X-Nowment-Time-Zone",
}

type Sessions interface {
	ReissueCookie(http.ResponseWriter, *http.Request) error
	ClearCookie(http.ResponseWriter, string)
}

func Accept(sessions Sessions, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r = r.Clone(r.Context())
		renameHeaders(r.Header)
		renameCookie(sessions, w, r)
		next.ServeHTTP(w, r)
	})
}

func renameHeaders(header http.Header) {
	for oldName, newName := range newHeaders {
		if values := header.Values(oldName); len(values) > 0 && len(header.Values(newName)) == 0 {
			header[newName] = values
		}
		header.Del(oldName)
	}
}

func renameCookie(sessions Sessions, w http.ResponseWriter, r *http.Request) {
	if _, err := r.Cookie(oldCookie); err != nil {
		return
	}
	_, err := r.Cookie(newCookie)
	onlyOld := err != nil
	cookies := r.Cookies()
	r.Header.Del("Cookie")
	for _, cookie := range cookies {
		if cookie.Name == oldCookie {
			if !onlyOld {
				continue
			}
			cookie.Name = newCookie
		}
		r.AddCookie(cookie)
	}
	if onlyOld && sessions.ReissueCookie(w, r) != nil {
		return
	}
	sessions.ClearCookie(w, oldCookie)
}
