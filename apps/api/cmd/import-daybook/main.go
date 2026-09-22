package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"daybook/api/internal/migration"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	if len(os.Args) != 3 || os.Args[1] != "--input" || os.Args[2] == "" {
		fail("usage: import-daybook --input <path>")
	}
	databaseURL := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if databaseURL == "" {
		fail("DATABASE_URL is required")
	}
	input, err := os.Open(os.Args[2])
	if err != nil {
		fail("open input")
	}
	defer input.Close()
	document, err := migration.Decode(input)
	if err != nil {
		fail("decode input")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		fail("create database pool")
	}
	defer pool.Close()
	started := time.Now()
	report, err := migration.Import(ctx, pool, document)
	if err != nil {
		fail(migration.OperatorDiagnostic(err))
	}
	result := struct {
		ElapsedMilliseconds int64 `json:"elapsedMilliseconds"`
		migration.Report
	}{time.Since(started).Milliseconds(), report}
	encoded, err := json.MarshalIndent(result, "", "  ")
	if err != nil {
		fail("encode report")
	}
	fmt.Println(string(encoded))
}

func fail(stage string) {
	fmt.Fprintln(os.Stderr, "import-daybook:", stage)
	os.Exit(1)
}
