package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const turnstileSiteverifyURL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

// errBotCheckFailed means the visitor's token is bad; any other error means the check could not run.
var errBotCheckFailed = errors.New("bot check failed")

type BotCheck interface {
	Verify(ctx context.Context, token string) error
}

type Turnstile struct {
	Secret, URL string
	Client      *http.Client
}

func (t Turnstile) Verify(ctx context.Context, token string) error {
	if token == "" || len(token) > 2048 {
		return errBotCheckFailed
	}
	target := t.URL
	if target == "" {
		target = turnstileSiteverifyURL
	}
	client := t.Client
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}
	// remoteip is optional and clientIP masks IPv6 to /64, so it is left out.
	form := url.Values{"secret": {t.Secret}, "response": {token}}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, target, strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response, err := client.Do(request)
	if err != nil {
		return fmt.Errorf("turnstile: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("turnstile: status %d", response.StatusCode)
	}
	var result struct {
		Success bool     `json:"success"`
		Codes   []string `json:"error-codes"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 4<<10)).Decode(&result); err != nil {
		return fmt.Errorf("turnstile: %w", err)
	}
	if result.Success {
		return nil
	}
	// hostname and action are not checked: the widget's hostname list in the Cloudflare dashboard binds the key to the domain.
	for _, code := range result.Codes {
		switch code {
		case "missing-input-response", "invalid-input-response", "timeout-or-duplicate":
		default:
			return fmt.Errorf("turnstile: %v", result.Codes)
		}
	}
	if len(result.Codes) == 0 {
		return fmt.Errorf("turnstile: no error codes")
	}
	return errBotCheckFailed
}
