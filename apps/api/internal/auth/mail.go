package auth

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type SMTP struct {
	Host       string
	Port       int
	From       string
	FromName   string
	Username   string
	Password   string
	RequireTLS bool
	limit      time.Duration
}

const mailConversationLimit = 30 * time.Second

func (sender SMTP) Send(to, subject, body string) error {
	connection, err := net.DialTimeout("tcp", net.JoinHostPort(sender.Host, strconv.Itoa(sender.Port)), 10*time.Second)
	if err != nil {
		return err
	}
	limit := sender.limit
	if limit == 0 {
		limit = mailConversationLimit
	}
	if err := connection.SetDeadline(time.Now().Add(limit)); err != nil {
		_ = connection.Close()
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
	_ = client.Quit()
	return nil
}

func message(from mail.Address, to, subject, body string, date time.Time, id string) string {
	domain := from.Address[strings.LastIndex(from.Address, "@")+1:]
	return "From: " + from.String() + "\r\nTo: " + to + "\r\nSubject: " + subject + "\r\nDate: " + date.Format(time.RFC1123Z) +
		"\r\nMessage-ID: <" + id + "@" + domain + ">\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n" + body + "\r\n"
}

type DailyCount struct {
	Sender Sender
	DB     *pgxpool.Pool
	Limit  int
	Now    func() time.Time
	Logger *slog.Logger
	mu     sync.Mutex
	day    string
	sent   int
}

const mailCountTimeout = 5 * time.Second

func (c *DailyCount) Send(to, subject, body string) error {
	if err := c.Sender.Send(to, subject, body); err != nil {
		return err
	}
	day := c.Now().UTC().Format(time.DateOnly)
	ctx, cancel := context.WithTimeout(context.Background(), mailCountTimeout)
	defer cancel()
	var sent int
	err := c.DB.QueryRow(ctx, `INSERT INTO mail_daily_counts (day, sent) VALUES ($1, 1) ON CONFLICT (day) DO UPDATE SET sent = mail_daily_counts.sent + 1 RETURNING sent`, day).Scan(&sent)
	c.mu.Lock()
	defer c.mu.Unlock()
	if err != nil {
		c.Logger.Error("count sent mail", "error", err)
		sent = 1
		if day == c.day {
			sent = c.sent + 1
		}
	}
	if day > c.day || (day == c.day && sent > c.sent) {
		c.day, c.sent = day, sent
	}
	if c.Limit == 0 {
		return nil
	}
	if (sent-1)*5 < c.Limit*4 && sent*5 >= c.Limit*4 {
		c.Logger.Warn("email sending near daily limit", "sent", sent, "limit", c.Limit)
	}
	if sent-1 < c.Limit && sent >= c.Limit {
		c.Logger.Error("email daily limit reached", "sent", sent, "limit", c.Limit)
	}
	return nil
}

func (c *DailyCount) NearLimit() bool {
	return c.Limit > 0 && c.today()*5 >= c.Limit*4
}

func (c *DailyCount) today() int {
	day := c.Now().UTC().Format(time.DateOnly)
	c.mu.Lock()
	defer c.mu.Unlock()
	if day != c.day {
		ctx, cancel := context.WithTimeout(context.Background(), mailCountTimeout)
		defer cancel()
		var sent int
		if err := c.DB.QueryRow(ctx, `SELECT sent FROM mail_daily_counts WHERE day = $1`, day).Scan(&sent); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			c.Logger.Error("read mail count", "error", err)
		}
		c.day, c.sent = day, sent
	}
	return c.sent
}
