FROM golang:1.27.5-alpine AS build

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/nowment-api ./cmd/api

FROM alpine:3.25

RUN addgroup -S -g 101 nowment && adduser -S -u 100 -G nowment nowment && mkdir -p /data/media && chown nowment:nowment /data/media && chmod 700 /data/media
COPY --from=build /out/nowment-api /usr/local/bin/nowment-api
USER nowment
EXPOSE 8080
ENTRYPOINT ["nowment-api"]
