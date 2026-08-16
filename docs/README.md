# Documentation

| Document | Covers |
|---|---|
| [architecture.md](./architecture.md) | The decoupled poller, service topology, what is deliberately absent |
| [data-model.md](./data-model.md) | Schema, indexes, pragmas, why SQLite |
| [polling-and-dormancy.md](./polling-and-dormancy.md) | Poll tiers, hibernation, gap backfill, key selection |
| [realtime-and-catchup.md](./realtime-and-catchup.md) | SSE, event log, the three catch-up layers |
| [security.md](./security.md) | Threat model, auth, sessions, credential encryption, headers |
| [observability.md](./observability.md) | Structured logging and the options ladder |
| [deployment.md](./deployment.md) | Images, CI, host vhost, backups, rollback |
| [development.md](./development.md) | Dev loop, hot reloading, tooling decisions, gotchas |

## Conventions

- English, factual, dense.
- Answer *why*, not only *what*: constraints, trade-offs, and rejected
  alternatives with the reason for rejection. That is what is missing six months
  later.
- Mermaid diagrams where a relationship reads better as a picture: `flowchart`
  for topology, `erDiagram` for the schema, `sequenceDiagram` for the SSE replay
  exchange, `stateDiagram-v2` for the dormancy lifecycle.
- Environment variables are documented as name, role, and **where the value
  lives — never the value**.
- Documentation ships with the feature it describes, in the same change.
