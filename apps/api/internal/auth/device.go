package auth

import "strings"

// deviceLabel turns a User-Agent into a coarse "<browser> on <system>" label for the signed-in devices list.
// Only the families below are named, so the stored label never carries versions or other detail from the header.
func deviceLabel(userAgent string) string {
	ua := strings.ToLower(userAgent)
	if ua == "" {
		return ""
	}
	browser := "Browser"
	switch {
	case strings.Contains(ua, "edg/") || strings.Contains(ua, "edga/") || strings.Contains(ua, "edgios/"):
		browser = "Edge"
	case strings.Contains(ua, "opr/") || strings.Contains(ua, "opera"):
		browser = "Opera"
	case strings.Contains(ua, "samsungbrowser/"):
		browser = "Samsung Internet"
	case strings.Contains(ua, "firefox/") || strings.Contains(ua, "fxios/"):
		browser = "Firefox"
	case strings.Contains(ua, "chrome/") || strings.Contains(ua, "crios/") || strings.Contains(ua, "chromium/"):
		browser = "Chrome"
	case strings.Contains(ua, "safari/") && strings.Contains(ua, "version/"):
		browser = "Safari"
	case strings.Contains(ua, "applewebkit/") && (strings.Contains(ua, "iphone") || strings.Contains(ua, "ipad")):
		// A Home Screen app on iOS sends WebKit without the Safari token.
		browser = "Safari"
	}
	system := ""
	switch {
	case strings.Contains(ua, "iphone"):
		system = "iPhone"
	case strings.Contains(ua, "ipad"):
		system = "iPad"
	case strings.Contains(ua, "android"):
		system = "Android"
	case strings.Contains(ua, "cros"):
		system = "ChromeOS"
	case strings.Contains(ua, "windows"):
		system = "Windows"
	case strings.Contains(ua, "macintosh") || strings.Contains(ua, "mac os x"):
		system = "macOS"
	case strings.Contains(ua, "linux"):
		system = "Linux"
	}
	if system == "" {
		return browser
	}
	return browser + " on " + system
}
