package auth

import (
	"crypto/tls"
	"fmt"
	"net"
	"net/smtp"
	"strconv"
	"time"
)

type SMTP struct {
	Host       string
	Port       int
	From       string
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
	_, err = fmt.Fprintf(writer, "From: %s\r\nTo: %s\r\nSubject: %s\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n", sender.From, to, subject, body)
	if closeError := writer.Close(); err == nil {
		err = closeError
	}
	if err != nil {
		return err
	}
	return client.Quit()
}
