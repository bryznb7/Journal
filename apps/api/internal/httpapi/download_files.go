package httpapi

import (
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"sync/atomic"
	"time"
)

const (
	maxDownloadFileBytes = 1 << 30
	downloadChunkBytes   = 256 * 1024
)

var downloadStall = 5 * time.Minute

var (
	errDownloadTooLarge = errors.New("download is larger than its limit")
	errDownloadsFull    = errors.New("download files use all their space")
)

type downloadFiles struct {
	bytes atomic.Int64
}

type downloadFile struct {
	files *downloadFiles
	file  *os.File
	size  int64
	limit int64
}

func (files *downloadFiles) create(limit int64) (*downloadFile, error) {
	file, err := os.CreateTemp("", "nowment-download-")
	if err != nil {
		return nil, err
	}
	if err := os.Remove(file.Name()); err != nil {
		_ = file.Close()
		return nil, err
	}
	return &downloadFile{files: files, file: file, limit: limit}, nil
}

func (download *downloadFile) Write(data []byte) (int, error) {
	length := int64(len(data))
	if length > download.limit-download.size {
		return 0, errDownloadTooLarge
	}
	if download.files.bytes.Add(length) > maxDownloadFileBytes {
		download.files.bytes.Add(-length)
		return 0, errDownloadsFull
	}
	download.size += length
	return download.file.Write(data)
}

func (download *downloadFile) send(response http.ResponseWriter) {
	response.Header().Set("Content-Length", strconv.FormatInt(download.size, 10))
	response.WriteHeader(http.StatusOK)
	if _, err := download.file.Seek(0, io.SeekStart); err != nil {
		return
	}
	controller := http.NewResponseController(response)
	for left := download.size; left > 0; {
		_ = controller.SetWriteDeadline(time.Now().Add(downloadStall))
		sent, err := io.CopyN(response, download.file, min(left, downloadChunkBytes))
		if err != nil {
			return
		}
		left -= sent
	}
	_ = controller.Flush()
	_ = controller.SetWriteDeadline(time.Time{})
}

func (download *downloadFile) close() {
	download.files.bytes.Add(-download.size)
	_ = download.file.Close()
}
