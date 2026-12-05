#!/usr/bin/env bash
# Rebuild and restart the backend on the server, then wait until it reports healthy.
# Caddy is restarted only when its Caddyfile changed.
#
# GitHub Actions runs this over SSH after checking out the commit to deploy:
#   git fetch origin && git checkout --detach <sha> && deploy/deploy.sh
# The checkout happens before this script starts, so it never changes under bash's feet.
set -euo pipefail

# The Caddyfile is bind-mounted as a single file. git checkout replaces a changed file with a new one,
# but a running container keeps seeing the old one, and `up -d` does not recreate Caddy when only that
# file changed. A restart mounts the new file. The new config is validated first, in a throwaway
# container, so a broken config fails the deploy while the running Caddy keeps serving the old one.
restart_caddy_if_changed() {
    if docker compose exec -T caddy cat /etc/caddy/Caddyfile | cmp -s - Caddyfile; then
        return 0
    fi

    echo "Caddyfile changed: validating it, then restarting Caddy"
    local output
    if ! output="$(docker compose run --rm --no-deps -T caddy \
        caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1)"; then
        echo "$output" >&2
        echo "Invalid Caddy config (Caddyfile or a site in sites/); Caddy keeps the old one" >&2
        exit 1
    fi

    docker compose restart caddy
    if ! docker compose exec -T caddy cat /etc/caddy/Caddyfile | cmp -s - Caddyfile; then
        echo "Caddy did not come back with the new Caddyfile" >&2
        docker compose logs --tail 50 caddy >&2
        exit 1
    fi
}

main() {
    cd "$(dirname "$0")"
    [[ -f .env ]] || { echo "deploy/.env is missing (copy .env.example)" >&2; exit 1; }

    echo "Deploying $(git rev-parse --short HEAD)"
    # Caddy sites of other apps (Caddyfile: import); created here so the folder belongs to this user, not root
    mkdir -p sites
    docker compose build backend
    docker compose up -d --remove-orphans
    restart_caddy_if_changed

    local container status
    container="$(docker compose ps -q backend)"
    for _ in $(seq 1 40); do
        status="$(docker inspect --format '{{.State.Health.Status}}' "$container")"
        if [[ "$status" == healthy ]]; then
            echo "Backend is healthy"
            docker image prune -f >/dev/null
            return 0
        fi
        sleep 3
    done
    echo "Backend did not become healthy (last status: $status)" >&2
    docker compose logs --tail 50 backend >&2
    exit 1
}

main "$@"
