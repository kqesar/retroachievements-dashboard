# RetroAchievements Dashboard

## RetroAchievements API

This project consumes the RetroAchievements Web API.

**Load the `retroachievements-api` skill before any task touching the RA API** — endpoint
choice, query params, response shapes, or the client/mapping layer. It holds the full
endpoint reference offline; do not fetch api-docs.retroachievements.org.

The RA layer lives in:

| Path | Role |
| :-- | :-- |
| `apps/api/src/ra/http-client.ts` | HTTP client + auth |
| `apps/api/src/ra/mappers.ts` | RA payload → domain model |
| `apps/api/src/poller/completion.ts` | background polling |

If a real response contradicts the skill's reference, reality wins: fix the code, then flag
the discrepancy so the skill can be corrected.
