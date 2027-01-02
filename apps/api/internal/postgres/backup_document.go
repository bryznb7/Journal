package postgres

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"strings"
)

type documentWriter struct {
	out      *bufio.Writer
	value    bytes.Buffer
	encoder  *json.Encoder
	indented bool
	fields   int
	items    int
}

func newDocumentWriter(out io.Writer, indented bool) *documentWriter {
	document := &documentWriter{out: bufio.NewWriterSize(out, 64*1024), indented: indented}
	document.encoder = json.NewEncoder(&document.value)
	document.encoder.SetEscapeHTML(indented)
	_ = document.out.WriteByte('{')
	return document
}

func (d *documentWriter) newLine(depth int) {
	if d.indented {
		_, _ = d.out.WriteString("\n" + strings.Repeat("  ", depth))
	}
}

func (d *documentWriter) name(name string) {
	if d.fields > 0 {
		_ = d.out.WriteByte(',')
	}
	d.fields++
	d.newLine(1)
	_, _ = d.out.WriteString(`"` + name + `":`)
	if d.indented {
		_ = d.out.WriteByte(' ')
	}
}

func (d *documentWriter) encode(value any, depth int) error {
	if d.indented {
		d.encoder.SetIndent(strings.Repeat("  ", depth), "  ")
	}
	d.value.Reset()
	if err := d.encoder.Encode(value); err != nil {
		return err
	}
	_, err := d.out.Write(bytes.TrimSuffix(d.value.Bytes(), []byte("\n")))
	return err
}

func (d *documentWriter) field(name string, value any) error {
	d.name(name)
	return d.encode(value, 1)
}

func (d *documentWriter) openList(name string) {
	d.name(name)
	_ = d.out.WriteByte('[')
	d.items = 0
}

func (d *documentWriter) item(value any) error {
	if d.items > 0 {
		_ = d.out.WriteByte(',')
	}
	d.items++
	d.newLine(2)
	return d.encode(value, 2)
}

func (d *documentWriter) closeList() {
	if d.items > 0 {
		d.newLine(1)
	}
	_ = d.out.WriteByte(']')
}

func (d *documentWriter) close() error {
	d.newLine(0)
	_, _ = d.out.WriteString("}\n")
	return d.out.Flush()
}
