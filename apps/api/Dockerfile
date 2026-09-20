FROM golang:1.27.1-alpine AS build

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/daybook-api ./cmd/api

FROM alpine:3.24

RUN addgroup -S daybook && adduser -S -G daybook daybook
COPY --from=build /out/daybook-api /usr/local/bin/daybook-api
USER daybook
EXPOSE 8080
ENTRYPOINT ["daybook-api"]
