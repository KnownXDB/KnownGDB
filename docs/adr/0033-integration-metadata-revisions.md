# ADR 0033: Integration metadata revisions

Status: implemented locally; hosted migration and acceptance pending.

`POST /api/v1/integrations/metadata/revisions` accepts an explicitly authorized
`catalog:write` credential and a complete metadata document for a canonical
`gameId`. The body contains `clientId`, `gameId`, `expectedRevisionId` (or null),
`data`, `source`, `confidence`, and `reason`. It validates the same metadata
contract as administrative edits, rejects inputs that validation would normalize,
and never truncates a field. Confidence with more than three decimal places is
rejected instead of being rounded. Requests exceeding the 1 MiB transport bound
are rejected intact; staged text transfers are not consumed by this operation.

The transaction rechecks the credential and active Super Admin owner, locks the
game, and saves a pending revision only if the expected revision remains current.
A credential-scoped client UUID and request digest make identical retries
idempotent; changed requests or stale revisions conflict. An audit event records
the credential and actor. This is a complete document replacement: the caller
must preserve all desired existing fields. It neither approves the revision nor
publishes the game, identities or assets. Only service role may execute the RPC.

Tests cover scoped access, exact long text, normalization rejection, retry and
conflict handling, and concurrent requests against isolated PostgreSQL. HTTP tests
use a simulated backend; staged long-text ingestion, full-stack and hosted
acceptance remain pending.
