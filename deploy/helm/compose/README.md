# compose Helm chart

Installs one compose server (one replica, one volume at `/data`) and, optionally, Dex.

```sh
helm repo add dex https://charts.dexidp.io
helm dependency update deploy/helm/compose        # only needed with dex.enabled=true
helm install shop deploy/helm/compose -n compose --create-namespace \
  --set image.repository=ghcr.io/your-org/compose-server --set image.tag=1.0.0 \
  --set secrets.apiToken=$(openssl rand -hex 32) \
  --set secrets.anthropicApiKey=... --set secrets.ghToken=... \
  --set auth.issuer=https://dex.example.com/dex \
  --set corsOrigins={https://shop.example.com} \
  --set ingress.enabled=true,ingress.host=shop.example.com
```

- `secrets.apiToken` has no default: with neither it nor `secrets.existingSecret` the chart
  refuses to render. To keep tokens out of Helm values, create a Secret with the keys
  `COMPOSE_API_TOKEN`, `ANTHROPIC_API_KEY`, `GH_TOKEN`, `GIT_USER_NAME`, `GIT_USER_EMAIL` and set
  `secrets.existingSecret`.
- `auth.issuer` is the public Dex URL (browsers and the pod both reach it). Leave it empty for
  token-only access. With `dex.enabled=true` the Dex subchart (version range `0.19.x`) is
  installed; configure it under `dex.config` and make its `issuer` equal `auth.issuer`.
- One release is one server. For several servers sharing one Dex, install one release per
  server and add each web origin to the Dex client; see `docs/deploy.md`.
- Capacity is not a chart value: set it with `PUT /server/settings`.
