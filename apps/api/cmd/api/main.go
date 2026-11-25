package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"daybook/api/internal/auth"
	"daybook/api/internal/config"
	"daybook/api/internal/httpapi"
	"daybook/api/internal/postgres"
	"daybook/api/internal/push"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "vapid-keys" {
		public, private, err := push.GenerateVAPIDKeys(rand.Reader)
		if err != nil {
			fmt.Fprintln(os.Stderr, "generate VAPID keys:", err)
			os.Exit(1)
		}
		fmt.Printf("VAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\n", public, private)
		return
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		logger.Error("create database pool", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	pingCtx, cancelPing := context.WithTimeout(ctx, 5*time.Second)
	err = pool.Ping(pingCtx)
	cancelPing()
	if err != nil {
		logger.Error("connect to database", "error", err)
		os.Exit(1)
	}
	store := postgres.NewStore(pool)
	mailer := &auth.DailyCount{Sender: auth.SMTP{Host: cfg.SMTPHost, Port: cfg.SMTPPort, From: cfg.SMTPFrom, FromName: cfg.SMTPFromName, Username: cfg.SMTPUsername, Password: cfg.SMTPPassword, RequireTLS: cfg.SMTPRequireTLS}, Limit: cfg.EmailDailyLimit, Now: time.Now, Logger: logger}
	accounts := auth.New(pool, cfg.Origin, mailer, time.Now, logger, cfg.TrustProxy, cfg.SignupAllowlist)
	if cfg.TurnstileSecret != "" {
		accounts.RequireBotCheck(auth.Turnstile{Secret: cfg.TurnstileSecret})
	}
	if cfg.TurnstileTestKeys {
		logger.Error("Turnstile test secret in use: the bot check passes or blocks everyone")
	}
	purgeTicker := time.NewTicker(time.Hour)
	defer purgeTicker.Stop()
	go accounts.RunPurge(ctx, purgeTicker.C)
	if cfg.VAPIDKey != nil {
		sender := push.Sender{Client: push.NewClient(), Now: time.Now, PublicKey: cfg.VAPIDPublicKey, Subject: cfg.VAPIDSubject, Key: cfg.VAPIDKey}
		scheduler := push.Scheduler{Store: store, Send: sender.Send, Now: time.Now, Logger: logger}
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		go scheduler.Run(ctx, ticker.C)
	}

	server := newServer(cfg, httpapi.New(httpapi.Options{
		Store: store, Authenticate: accounts.Middleware, RegisterAuth: accounts.Register,
		Now:            time.Now,
		Today:          func() string { return time.Now().In(cfg.CompatibilityZone).Format(time.DateOnly) },
		Logger:         logger,
		VAPIDPublicKey: cfg.VAPIDPublicKey,
		MailNearLimit:  mailer.NearLimit,
		DBPing:         pool.Ping,
	}), logger)
	errorsFromServer := make(chan error, 1)
	go func() {
		logger.Info("API listening", "address", cfg.Address)
		errorsFromServer <- server.ListenAndServe()
	}()

	select {
	case err = <-errorsFromServer:
		if !errors.Is(err, http.ErrServerClosed) {
			logger.Error("serve API", "error", err)
			os.Exit(1)
		}
	case <-ctx.Done():
		shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
		defer cancelShutdown()
		if err = server.Shutdown(shutdownCtx); err != nil {
			logger.Error("shut down API", "error", err)
			os.Exit(1)
		}
	}
}

func newServer(cfg config.Config, handler http.Handler, logger *slog.Logger) *http.Server {
	// ErrorLog sends handler panics (and their stack) to the JSON logger instead of unstructured stderr.
	return &http.Server{Addr: cfg.Address, Handler: handler, ReadHeaderTimeout: 5 * time.Second,
		ErrorLog: slog.NewLogLogger(logger.Handler(), slog.LevelError),
		// ReadTimeout covers the body: long enough for a 50 MiB restore on a slow link, finite so trickled bodies free their goroutine.
		ReadTimeout: 5 * time.Minute, IdleTimeout: 120 * time.Second}
}
