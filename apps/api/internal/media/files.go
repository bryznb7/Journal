package media

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	thumbSuffix = ".thumb"
	tempPrefix  = ".tmp-"
)

type Files struct {
	Dir string
	Now func() time.Time
}

func (f Files) userDir(userID int64) string {
	return filepath.Join(f.Dir, strconv.FormatInt(userID, 10))
}

func (f Files) path(userID int64, id string, thumb bool) string {
	name := id
	if thumb {
		name += thumbSuffix
	}
	return filepath.Join(f.userDir(userID), name)
}

func (f Files) Stage(userID int64, source io.Reader, limit int64) (string, int64, error) {
	dir := f.userDir(userID)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", 0, err
	}
	suffix := make([]byte, 8)
	if _, err := rand.Read(suffix); err != nil {
		return "", 0, err
	}
	name := filepath.Join(dir, tempPrefix+hex.EncodeToString(suffix))
	out, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return "", 0, err
	}
	written, err := io.Copy(out, io.LimitReader(source, limit+1))
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err == nil && written > limit {
		err = ErrTooLarge
	}
	if err != nil {
		_ = os.Remove(name)
		return "", 0, err
	}
	return name, written, nil
}

func (f Files) Publish(userID int64, id, file, thumb string) error {
	if err := os.Link(file, f.path(userID, id, false)); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return ErrExists
		}
		return err
	}
	if thumb != "" {
		if err := os.Link(thumb, f.path(userID, id, true)); err != nil {
			_ = os.Remove(f.path(userID, id, false))
			if errors.Is(err, fs.ErrExist) {
				return ErrExists
			}
			return err
		}
	}
	return nil
}

func (f Files) Discard(names ...string) {
	for _, name := range names {
		if name != "" {
			_ = os.Remove(name)
		}
	}
}

func (f Files) Open(userID int64, id string, thumb bool) (*os.File, int64, error) {
	file, err := os.Open(f.path(userID, id, thumb))
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, 0, ErrNotFound
		}
		return nil, 0, err
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, 0, err
	}
	return file, info.Size(), nil
}

func (f Files) Remove(userID int64, id string) {
	_ = os.Remove(f.path(userID, id, false))
	_ = os.Remove(f.path(userID, id, true))
}

type KnownIDs func(ctx context.Context, userID int64) (ids map[string]bool, userExists bool, err error)

func (f Files) Sweep(ctx context.Context, known KnownIDs) (removed int, err error) {
	entries, err := os.ReadDir(f.Dir)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return 0, nil
		}
		return 0, err
	}
	cutoff := f.now().Add(-OrphanAge)
	for _, entry := range entries {
		if ctx.Err() != nil {
			return removed, ctx.Err()
		}
		userID, parseErr := strconv.ParseInt(entry.Name(), 10, 64)
		if !entry.IsDir() || parseErr != nil || strconv.FormatInt(userID, 10) != entry.Name() {
			continue
		}
		ids, exists, knownErr := known(ctx, userID)
		if knownErr != nil {
			return removed, knownErr
		}
		dir := f.userDir(userID)
		files, readErr := os.ReadDir(dir)
		if readErr != nil {
			return removed, readErr
		}
		for _, file := range files {
			id := strings.TrimSuffix(file.Name(), thumbSuffix)
			if !strings.HasPrefix(file.Name(), tempPrefix) && ValidID(id) && ids[id] {
				continue
			}
			info, infoErr := file.Info()
			if infoErr != nil || info.ModTime().After(cutoff) {
				continue
			}
			if os.Remove(filepath.Join(dir, file.Name())) == nil {
				removed++
			}
		}
		if !exists {
			_ = os.Remove(dir)
		}
	}
	return removed, nil
}

func (f Files) now() time.Time {
	if f.Now == nil {
		return time.Now()
	}
	return f.Now()
}
