# Observability

## What is in place, at zero memory cost

- **Structured JSON logs** (pino). Machine-readable without a parsing stack.
- **A correlation id per request** (`reqId`), propagated to every line, so one
  request can be followed end to end.
- **Redaction at the source**: cookies, authorization headers, and any field
  named `password`, `currentPassword`, `newPassword` or `apiKey` never reach a
  log line.
- **Failed logins logged at `warn`** with IP and login — directly consumable by
  fail2ban.
- **Credential decryptions logged**, so unusual access to RA keys is visible.
- **Per-key call volume** is already known by the token bucket, which makes a
  sudden spike free to detect.

## Where to go next — a proposal, not a decision

| Option | RAM | Verdict |
|---|---|---|
| JSON + `docker logs` / journald + rotation | ~0 | **In place.** Enough to debug at this scale. |
| **+ Dozzle** (web log viewer) | ~15-20 MB | Good value once reading logs over SSH becomes tiresome. Mount the Docker socket read-only and keep it off any published port. |
| Grafana + Loki + Promtail | ~250-400 MB | **Out of proportion here**: 15-20 % of the VPS for a ten-user dashboard. |
| Collector → managed free tier | ~30-50 MB | Best option if metrics and alerting become worth having, without spending local RAM. |

Recommendation: stay at level one, add Dozzle when a UI would genuinely help.

The trigger for going further is easy to name: **the first incident that costs
more time to diagnose than the stack would cost to run.**

## Useful signals already emitted

| Event | Level | Why it matters |
|---|---|---|
| `poller started` | info | Confirms the background loop is alive |
| `account auto-paused after inactivity` | info | Explains why an account went quiet |
| `no usable API key left for account` | warn | Someone must renew a key |
| `API key rejected` | warn | Distinguishes a real rejection from an outage |
| `backfill hit the chunk ceiling` | warn | A very long gap is still being walked |
| `SSE connection cap reached` | warn | The 64-connection ceiling was hit |
| `failed login attempt` | warn | Brute-force signal, fail2ban-friendly |

## Health

`GET /api/health` returns status, uptime and the current number of open SSE
streams. It backs the container healthcheck and `depends_on: service_healthy`.

## Watching resource use

```bash
docker stats --no-stream
```

Memory should be stable, not merely below the limit: the ceilings that keep it
that way are the SSE connection cap, the bounded SQLite page cache, event
retention, and the per-poll game fan-out. A slow climb over hours means one of
those bounds has been removed.
