# ADR 0033: Integration metadata revisions

Status: implemented locally; hosted migration and acceptance pending.

`GET /api/v1/integrations/games/{gameId}/metadata` requires a `catalog:write`
credential and returns the latest complete revision, approved revision ID and
the existing baseline. The database rechecks the credential, expiration and its
active Super Admin owner. Responses are private and not cached. Missing games
return 404; callers must not treat an absent revision as evidence that baseline
localizations are absent. Read and write are separate operations: the returned
revision ID must be passed as `expectedRevisionId` so concurrent edits conflict.

`POST /api/v1/integrations/metadata/revisions` accepts an explicitly authorized
`catalog:write` credential and a complete metadata document for a canonical
`gameId`. The body contains `clientId`, `gameId`, `expectedRevisionId` (or null),
`data`, `source`, `confidence`, and `reason`. It validates the same metadata
contract as administrative edits, rejects inputs that validation would normalize,
and never truncates a field. Confidence with more than three decimal places is
rejected instead of being rounded. Inline requests exceeding the 1 MiB transport bound are rejected intact. A
request may instead provide `transferId` in place of `data`, referencing a
completed UTF-8 transfer containing the entire metadata document as JSON. The
same credential must hold both `intake:text` and `catalog:write` and own the
transfer. The server rechecks size, SHA-256 and Unicode before parsing and
validating the full document. The existing transfer limit is 64 MiB; larger
documents remain on the client and are not truncated.

The transaction rechecks the credential and active Super Admin owner, locks the
game, and saves a pending revision only if the expected revision remains current.
A credential-scoped client UUID and request digest make identical retries
idempotent; changed requests or stale revisions conflict. An audit event records
the credential and actor. This is a complete document replacement: the caller
must preserve all desired existing fields. It neither approves the revision nor
publishes the game, identities or assets. Only service role may execute the RPC.

Identical retries reuse the same metadata `clientId`; if a completed transfer
expires, the client can stage the identical document again and retry. The transfer
remains private and is not automatically deleted. Assembly and validation currently
materialize the complete document in database and API memory, so large transfers
have corresponding memory and bandwidth costs.

Tests cover scoped access, exact long text, normalization rejection, retry and
conflict handling, concurrent requests and staged integrity against isolated
PostgreSQL. HTTP tests use a simulated backend; full-stack and hosted acceptance
remain pending.
