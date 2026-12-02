# Holoraa API image (Render). Build context is ./backend.
#
# The Go minor version is pinned by the base tag; go.mod requires 1.27.3, and the toolchain
# directive downloads exactly that patch release at build time when the base image is older.
FROM golang:1.27-alpine AS build
ARG VERSION=0.0.0-dev
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath \
    -ldflags "-s -w -X github.com/Cholan-kinnera/holoraa/backend/internal/version.Version=${VERSION}" \
    -o /out/api ./cmd/api

FROM alpine:3.22
RUN adduser -D -u 10001 holoraa
COPY --from=build /out/api /usr/local/bin/api
USER holoraa
# Render injects PORT; HOLORAA_HTTP_ADDR is set explicitly in render.yaml.
EXPOSE 10000
# One instance only (the realtime hub is process-local). Migrations run forward-only, then serve.
CMD ["sh", "-c", "api migrate up && exec api serve"]
