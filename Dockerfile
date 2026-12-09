FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY web ./web
RUN mkdir -p -m 0700 /out/data \
    && chown 65532:65532 /out/data \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/signtools-relay . \
    && ln -s signtools-relay /out/makerelay

FROM scratch
COPY --from=build /out/ /
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV RELAY_DATA_DIR=/data
USER 65532:65532
EXPOSE 8091
ENTRYPOINT ["/signtools-relay"]
