#!/usr/bin/env bash
# Runs the #[ignore]d DB integration tests against a throwaway postgres:16 container that is
# always removed afterwards, even on failure or Ctrl-C. Exits with cargo's exit code.
set -u
cd "$(dirname "$0")/.."

name=plotline-pg-test
trap 'docker rm -f "$name" >/dev/null 2>&1' EXIT
trap 'exit 130' INT TERM

docker rm -f "$name" >/dev/null 2>&1
# 127.0.0.1::5432 lets docker pick a free host port.
docker run -d --rm --name "$name" -e POSTGRES_PASSWORD=pg -e POSTGRES_DB=plotline_test \
  -p 127.0.0.1::5432 postgres:16 >/dev/null || exit 1
port=$(docker port "$name" 5432/tcp | head -n1 | sed 's/.*://')

# The image restarts postgres once during init, so wait for a real query to succeed twice.
ok=0
for _ in $(seq 1 60); do
  if docker exec "$name" psql -U postgres -d plotline_test -tAc 'select 1' >/dev/null 2>&1; then
    ok=$((ok + 1))
    [ "$ok" -ge 2 ] && break
  else
    ok=0
  fi
  sleep 1
done
[ "$ok" -ge 2 ] || { echo "postgres did not become ready" >&2; exit 1; }

TEST_DATABASE_URL="postgres://postgres:pg@127.0.0.1:$port/plotline_test" \
  cargo test -- --ignored --test-threads=1
