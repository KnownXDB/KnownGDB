# ADR 0032: Integration draft intake

Status: implemented locally; hosted migration and acceptance pending.

An integration credential explicitly granted `catalog:write` can submit one
private catalog draft through `POST /api/v1/integrations/games/drafts`.
The body contains a UUID `clientId` and `data` with `title`, canonical lower-case
`language`, `source` (HTTPS), `sourceKind`, `itemType` and one `identity` object
containing `provider`, `namespace`, `kind` and `value`. The stored game retains
its own UUID. The title and identity are submitted in review; neither is public
or automatically approved. Text, credits, additional identities, assets and
publication are outside this operation.

The transaction rechecks the credential and its active Super Admin owner, stores
an audit event, and uses credential-scoped client IDs and a digest of the request
to make exact retries idempotent. Different content under the same client ID is a
conflict. Existing matching titles and identities, including private records,
produce a conflict and must be reviewed. Advisory and table locks serialize
relevant checks. A missing exact title or identity does not prove that a game
has no other aliases or provider identifiers; the caller must review candidates.

Only the server service role can execute the transaction. Existing credential
quota and revocation apply. Requests remain limited to 4 KiB, and this endpoint
cannot consume staged long text. The API returns 201 for a newly created draft,
200 for an identical retry, and 409 for conflicts. It does not publish a game.
Database tests use isolated PostgreSQL and API tests use a simulated backend;
they do not establish full-stack or hosted acceptance.
