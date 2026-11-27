# Deploying the compose server

The server (API, scheduler, Claude Code and Copilot CLIs) ships as one container image built from
the repository `Dockerfile`: non-root (uid 10001), port 8765, state under `/data`, `GET /health`.
Sign-in uses [Dex](https://dexidp.io); with no `auth.issuer` configured only the shared token
works.

| Target | Files | Guide |
| --- | --- | --- |
| Docker Compose | `deploy/docker-compose/` | `deploy/docker-compose/README.md` |
| Kubernetes | `deploy/kubernetes/` | `deploy/kubernetes/README.md` |
| Helm | `deploy/helm/compose/` | `deploy/helm/compose/README.md` |

## Docker Compose

```sh
cd deploy/docker-compose
cp .env.example .env     # ANTHROPIC_API_KEY, GH_TOKEN, COMPOSE_API_TOKEN, git identity
docker compose up -d --build
```

Dex and the server share one network namespace so `http://localhost:5556/dex` is the same issuer
for browsers and the server.
Both ports are published on `127.0.0.1` only; to serve other machines, put a TLS reverse proxy
in front (see `deploy/docker-compose/README.md`).

## Kubernetes

```sh
kubectl apply -f deploy/kubernetes/namespace.yaml
kubectl apply -f compose-secret.yaml        # from compose-secret.example.yaml
kubectl apply -k deploy/kubernetes
```

The issuer is the public Dex URL (`https://dex.example.com/dex`, through the ingress), reached by
browsers and the pod alike, so no network trick is needed.

## Helm

```sh
helm dependency update deploy/helm/compose   # always first; fetches the declared Dex dependency
helm install shop deploy/helm/compose -n compose --create-namespace -f my-values.yaml
```

`helm dependency update` is needed before lint, template and install even when Dex is off, because Helm requires every declared dependency to be fetched (the repository URL in `Chart.yaml` is enough; no `helm repo add`). Set `secrets.apiToken` (or `secrets.existingSecret`), `auth.issuer`, `corsOrigins` and the
ingress host. Enable the bundled Dex subchart with `dex.enabled=true`.

## Secrets each server needs

| Variable | Purpose |
| --- | --- |
| `COMPOSE_API_TOKEN` | Required. The shared service token (acts as `service`, an Admin). Generate: `openssl rand -hex 32`. No default anywhere. |
| `ANTHROPIC_API_KEY` | The Claude Code engine. |
| `GH_TOKEN` | The Copilot CLI engine; also authenticates GitHub HTTPS clones through a git credential helper that reads it when git asks, so it never reaches `.git/config` or a URL. |
| `GIT_USER_NAME`, `GIT_USER_EMAIL` | Identity for commits the engines make. |

## Several servers, one Dex

Run one Dex and one server per team or product: a Docker Compose project, or one Helm release
(and namespace) per server. All servers set the same `auth.issuer`. Add each server's web origin
to the Dex client (`compose-web` redirect URI `https://<server>/callback`) and to that server's
`corsOrigins`. The desktop client (`compose-desktop`) needs nothing extra. Each server has its own
`COMPOSE_API_TOKEN`, repos, members and work items.

## One server is one replica

A server owns a SQLite database and a scheduler, so it runs as exactly one replica
(`replicas: 1`, `strategy: Recreate`) on one `ReadWriteOnce` volume. Scale by adding servers,
not replicas. Concurrent work is capped by capacity (default 3 work item runs). The starting value is
`server.capacity` in `config.yml` (the Helm value `server.capacity`); an Admin's change through
`PUT /server/settings` (see `docs/api.md`) takes precedence once made.

## Keep the data

The Helm chart's data claim is annotated `helm.sh/resource-policy: keep`: `helm uninstall`
leaves it (and the database, audit trail and repos on it) in place. Delete it with
`kubectl delete pvc <name>` only when you mean to drop the server's data. To install a release
on a claim you manage, or on the one an earlier release left behind, set
`persistence.existingClaim=<name>`; the chart then creates no claim of its own.

## The first Admin

Dex password users carry no groups, so nobody is an Admin by group yet. Use a connector that
returns groups and add `compose-admins` to the person's groups, or use the shared token (an Admin)
to make the first Superuser for a repo: `PUT /repos/<repo>/members` with
`{"email": "...", "role": "superuser"}`.

## Back up

Everything is in `/data` (repos, runs, the database, config). Stop writes, then copy it:
snapshot the volume, or `tar` it from a pod or container that mounts it (for Docker Compose, see
`deploy/docker-compose/README.md`). Dex's own state matters only for stored sessions; static
clients and users live in its config.
