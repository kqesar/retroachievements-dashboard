# Security policy

## Supported versions

Only the latest images built from `main` (`ghcr.io/kqesar/ra-dashboard-api:latest` and
`ghcr.io/kqesar/ra-dashboard-web:latest`) receive fixes. There are no maintained release branches.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub instead:
[**Report a vulnerability**](https://github.com/kqesar/retroachievements-dashboard/security/advisories/new).
Only the maintainer sees the report.

Include what you can: the affected component (API, web, deployment files), steps to reproduce,
and the impact you expect. This is a personal project maintained on spare time: expect an
acknowledgement within a week, and a fix or a mitigation plan as soon as the issue is confirmed.

## Scope

In scope: authentication and sessions, encryption of the stored RetroAchievements API keys,
access control between dashboard users, the SSE stream, and the shipped Docker / nginx
configuration.

Out of scope: the RetroAchievements API itself (report those to RetroAchievements), and
deployments that diverge from [`docs/deployment.md`](./docs/deployment.md), for example
secrets passed as plain environment variables.

The threat model and the controls behind it are described in
[`docs/security.md`](./docs/security.md).
