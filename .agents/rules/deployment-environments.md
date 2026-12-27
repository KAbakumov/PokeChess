---
trigger: always_on
description: Mandatory Cloud Run dev vs production deployment policy for PokéChess Arena.
---

# Deployment Environments & Policy (`dev` vs `prod`)

PokéChess Arena has two separate Google Cloud Run services in GCP project `zen-proxy-63zd3`, region `us-east1`:

| Environment | Cloud Run Service | Live URL |
| --- | --- | --- |
| **Development (`dev`)** | `pokechess-arena-dev` | `https://pokechess-arena-dev-278266250854.us-east1.run.app` |
| **Production (`prod`)** | `pokechess-arena` | `https://pokechess-arena.cloud.run` |

## Mandatory Rule
- Whenever the user asks for code changes, bug fixes, experiments, or new features, **deploy ONLY to `dev` (`pokechess-arena-dev`)** with `--set-env-vars APP_ENV=dev`.
- **NEVER deploy to `prod` (`pokechess-arena`)** unless the user **explicitly** asks to deploy or promote changes to production.
- Always run `npm install`, `npm test`, `node --check server.js`, `npm run build`, and `npm prune --omit=dev` before deploying `pokechess-arena-dev` (`--source . --no-build --base-image=nodejs22 --run-upload --region=us-east1 --allow-unauthenticated --max=1 --no-cpu-boost --labels=managed-by=antigravity --quiet`).
