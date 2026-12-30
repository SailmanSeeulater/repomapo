#!/bin/sh
# Runs Mordi with tracing on, as its own compose project ("mordi-trace"), so its database
# volume and containers are separate from any other Mordi on this machine.
#
#   runtime/mordi/trace.sh up        build the backend from ../mordi and start it, with Jaeger
#   runtime/mordi/trace.sh down      stop it and keep the data;  "down -v" also drops the data
#   runtime/mordi/trace.sh logs -f backend
#
# Traces: http://localhost:16686   API: http://localhost:8080
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
MORDI=${MORDI:-$ROOT/../mordi}
export OTEL_AGENT_DIR="$ROOT/.cache/otel"
[ -f "$OTEL_AGENT_DIR/opentelemetry-javaagent.jar" ] || { echo "no agent at $OTEL_AGENT_DIR (see runtime/README.md)"; exit 1; }

# Throwaway secrets for this local copy only, made once.
ENV="$OTEL_AGENT_DIR/mordi.env"
[ -f "$ENV" ] || printf 'DB_PASSWORD=%s\nJWT_SECRET=%s\n' "$(openssl rand -hex 16)" "$(openssl rand -base64 48 | tr -d '\n')" > "$ENV"

# The method list, when runtime/methods.mjs has written one.
export OTEL_METHODS=""
[ -f "$OTEL_AGENT_DIR/methods.txt" ] && OTEL_METHODS=$(cat "$OTEL_AGENT_DIR/methods.txt")

compose() { docker compose -p mordi-trace --env-file "$ENV" -f "$MORDI/docker-compose.yml" -f "$HERE/compose.trace.yml" "$@"; }
if [ "${1:-}" = up ]; then
  compose build backend
  compose up -d backend
else
  compose "$@"
fi
