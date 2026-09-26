package main

import (
	"context"
	"errors"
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
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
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
	accounts := auth.New(pool, cfg.Origin, auth.SMTP{Host: cfg.SMTPHost, Port: cfg.SMTPPort, From: cfg.SMTPFrom, Username: cfg.SMTPUsername, Password: cfg.SMTPPassword, RequireTLS: cfg.SMTPRequireTLS}, time.Now, logger)

	server := &http.Server{
		Addr: cfg.Address,
		Handler: httpapi.New(httpapi.Options{
			Store: store, Authenticate: accounts.Middleware, RegisterAuth: accounts.Register,
			Now:    time.Now,
			Today:  func() string { return time.Now().In(cfg.CompatibilityZone).Format(time.DateOnly) },
			Logger: logger,
		}),
		ReadHeaderTimeout: 5 * time.Second,
	}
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
