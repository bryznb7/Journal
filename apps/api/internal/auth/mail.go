package auth

import (
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"fmt"
	"log/slog"
	"net"
	"net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type SMTP struct {
	Host       string
	Port       int
	From       string
	FromName   string
	Username   string
	Password   string
	RequireTLS bool
}

func (sender SMTP) Send(to, subject, body string) error {
	connection, err := net.DialTimeout("tcp", net.JoinHostPort(sender.Host, strconv.Itoa(sender.Port)), 10*time.Second)
	if err != nil {
		return err
	}
	client, err := smtp.NewClient(connection, sender.Host)
	if err != nil {
		_ = connection.Close()
		return err
	}
	defer client.Close()
	if sender.RequireTLS {
		if ok, _ := client.Extension("STARTTLS"); !ok {
			return fmt.Errorf("SMTP server does not support STARTTLS")
		}
		if err := client.StartTLS(&tls.Config{ServerName: sender.Host, MinVersion: tls.VersionTLS12}); err != nil {
			return err
		}
	}
	if sender.Username != "" {
		if err := client.Auth(smtp.PlainAuth("", sender.Username, sender.Password, sender.Host)); err != nil {
			return err
		}
	}
	if err := client.Mail(sender.From); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	writer, err := client.Data()
	if err != nil {
		return err
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		_ = writer.Close()
		return err
	}
	_, err = fmt.Fprint(writer, message(mail.Address{Name: sender.FromName, Address: sender.From}, to, subject, body, time.Now(), hex.EncodeToString(id)))
	if closeError := writer.Close(); err == nil {
		err = closeError
	}
	if err != nil {
		return err
	}
	// The server accepted the message when the DATA writer closed, so a failed QUIT must not report the mail as unsent.
	_ = client.Quit()
	return nil
}

// message builds the full RFC 5322 text. Date, Message-ID and MIME-Version keep
// providers spam filters from penalising the mail.
func message(from mail.Address, to, subject, body string, date time.Time, id string) string {
	domain := from.Address[strings.LastIndex(from.Address, "@")+1:]
	return "From: " + from.String() + "\r\nTo: " + to + "\r\nSubject: " + subject + "\r\nDate: " + date.Format(time.RFC1123Z) +
		"\r\nMessage-ID: <" + id + "@" + domain + ">\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n" + body + "\r\n"
}

// DailyCount wraps a Sender and counts accepted messages per UTC day.
// shortcut: the count lives in memory and restarts at 0 when the api restarts; move it to a table if deploys become frequent.
type DailyCount struct {
	Sender Sender
	Limit  int
	Now    func() time.Time
	Logger *slog.Logger
	mu     sync.Mutex
	day    string
	sent   int
}

func (c *DailyCount) Send(to, subject, body string) error {
	if err := c.Sender.Send(to, subject, body); err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	prev := c.today()
	c.sent++
	if c.Limit == 0 {
		return nil
	}
	if prev*5 < c.Limit*4 && c.sent*5 >= c.Limit*4 {
		c.Logger.Warn("email sending near daily limit", "sent", c.sent, "limit", c.Limit)
	}
	if prev < c.Limit && c.sent >= c.Limit {
		c.Logger.Error("email daily limit reached", "sent", c.sent, "limit", c.Limit)
	}
	return nil
}

func (c *DailyCount) NearLimit() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.Limit > 0 && c.today()*5 >= c.Limit*4
}

// today resets the count when the UTC date changes and returns it; c.mu must be held.
func (c *DailyCount) today() int {
	if day := c.Now().UTC().Format(time.DateOnly); day != c.day {
		c.day, c.sent = day, 0
	}
	return c.sent
}
