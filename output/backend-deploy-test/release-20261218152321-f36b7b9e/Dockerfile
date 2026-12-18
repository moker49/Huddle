FROM alpine:3.21
ARG PB_VERSION=0.40.6
RUN apk add --no-cache ca-certificates unzip \
    && wget -O /tmp/pocketbase.zip "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_amd64.zip" \
    && unzip /tmp/pocketbase.zip pocketbase -d /app \
    && rm /tmp/pocketbase.zip
COPY pb_hooks /app/pb_hooks
COPY pb_migrations /app/pb_migrations
WORKDIR /app
EXPOSE 8090
ENTRYPOINT ["/app/pocketbase", "serve", "--http=0.0.0.0:8090", "--dir=/pb_data", "--hooksDir=/app/pb_hooks", "--migrationsDir=/app/pb_migrations", "--dev=false"]
