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
	"daybook/api/internal/media"
	"daybook/api/internal/oldnames"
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
	mailer := &auth.DailyCount{Sender: auth.SMTP{Host: cfg.SMTPHost, Port: cfg.SMTPPort, From: cfg.SMTPFrom, FromName: cfg.SMTPFromName, Username: cfg.SMTPUsername, Password: cfg.SMTPPassword, RequireTLS: cfg.SMTPRequireTLS}, DB: pool, Limit: cfg.EmailDailyLimit, Now: time.Now, Logger: logger}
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
	var mediaFiles *media.Files
	if cfg.MediaDir != "" {
		mediaFiles = &media.Files{Dir: cfg.MediaDir, Now: time.Now}
		sweepTicker := time.NewTicker(time.Hour)
		defer sweepTicker.Stop()
		go runMediaSweep(ctx, sweepTicker.C, mediaFiles, store, logger)
	} else {
		logger.Warn("DAYBOOK_MEDIA_DIR is not set: photos and audio are turned off")
	}
	schedulerDone := make(chan struct{})
	go accounts.RunPrune(ctx)
	if cfg.VAPIDKey != nil {
		sender := push.Sender{Client: push.NewClient(), Now: time.Now, PublicKey: cfg.VAPIDPublicKey, Subject: cfg.VAPIDSubject, Key: cfg.VAPIDKey}
		scheduler := push.Scheduler{Store: store, Send: sender.Send, Now: time.Now, Logger: logger}
		ticker := time.NewTicker(push.TickInterval)
		defer ticker.Stop()
		go func() {
			defer close(schedulerDone)
			scheduler.Run(ctx, ticker.C)
		}()
	} else {
		close(schedulerDone)
	}

	server := newServer(cfg, oldnames.Accept(accounts, httpapi.New(httpapi.Options{
		Store: store, Authenticate: accounts.Middleware, RegisterAuth: accounts.Register,
		Now:            time.Now,
		Today:          func() string { return time.Now().In(cfg.CompatibilityZone).Format(time.DateOnly) },
		Logger:         logger,
		VAPIDPublicKey: cfg.VAPIDPublicKey,
		MailNearLimit:  mailer.NearLimit,
		DBPing:         pool.Ping,
		CheckPassword:  accounts.CheckPassword,
		Media:          mediaFiles,
	})), logger)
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
		select {
		case <-schedulerDone:
		case <-shutdownCtx.Done():
		}
	}
}

func newServer(cfg config.Config, handler http.Handler, logger *slog.Logger) *http.Server {
	return &http.Server{Addr: cfg.Address, Handler: handler, ReadHeaderTimeout: 5 * time.Second,
		ErrorLog:    slog.NewLogLogger(logger.Handler(), slog.LevelError),
		ReadTimeout: 5 * time.Minute, IdleTimeout: 120 * time.Second}
}

func runMediaSweep(ctx context.Context, ticks <-chan time.Time, files *media.Files, store *postgres.Store, logger *slog.Logger) {
	for {
		removed, err := files.Sweep(ctx, store.KnownMediaIDs)
		if err != nil && ctx.Err() == nil {
			logger.Error("sweep media files", "error", err)
		} else if removed > 0 {
			logger.Info("swept media files", "removed", removed)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticks:
		}
	}
}
