package auth

import "regexp"

var emailPattern = regexp.MustCompile(`[^\s<>"'@]+@[^\s<>"'@]+`)

func redactEmails(s string) string { return emailPattern.ReplaceAllString(s, "<email>") }
