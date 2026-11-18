package auth

import "regexp"

// Any local@domain shape is redacted, including dotless and non-ASCII domains.
var emailPattern = regexp.MustCompile(`[^\s<>"'@]+@[^\s<>"'@]+`)

func redactEmails(s string) string { return emailPattern.ReplaceAllString(s, "<email>") }
