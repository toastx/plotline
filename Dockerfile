# bookworm in both stages: glibc must match, or the binary dies on exec.
FROM rust:slim-bookworm AS builder
WORKDIR /app
# app/ (frontend) is never copied.
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --locked --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/target/release/plotline-api /usr/local/bin/plotline-api
# `plotline-api migrate` reads supabase/migrations relative to the cwd.
COPY supabase/migrations ./supabase/migrations
EXPOSE 8080
CMD ["plotline-api"]
