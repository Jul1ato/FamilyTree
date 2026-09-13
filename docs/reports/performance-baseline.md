# Performance baseline

Historical observations and their caveats are preserved verbatim in [the implementation specification](../plans/instant-app-performance.md#2-historical-measurements-and-corrected-measurement-contract). They are diagnostic observations, not acceptance baselines.

Corrected baseline: pending recovery stability confirmation and isolated measurements. No results or budgets are inferred from network-idle or skeleton timings.

Environment: native PostgreSQL 17, PostgREST 14.5, local production Next.js build, 13,307 synthetic people, dedicated owner/editor/viewer identities. Auth transport uses an explicitly emulated local gateway; RLS and all SQL execute in PostgreSQL. Hosted-network and auth-service latency are outside this environment and must be reported separately.
