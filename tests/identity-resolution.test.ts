import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyCandidates,
  parseIdentities,
} from "../apps/api/src/identity-resolution.ts";

test("identity resolution treats conflicting or uncertain evidence conservatively", () => {
  const row = (game_id: string, evidence_status: string) => ({
    game_id,
    evidence_status,
  });
  assert.equal(classifyCandidates([], false).status, "not_found");
  assert.equal(classifyCandidates([row("a", "verified")], false).gameId, "a");
  assert.equal(
    classifyCandidates([row("a", "verified"), row("b", "verified")], false)
      .status,
    "conflict",
  );
  assert.equal(
    classifyCandidates([row("a", "observed")], false).status,
    "review",
  );
  assert.equal(
    classifyCandidates([row("a", "conflicted")], false).status,
    "conflict",
  );
  assert.equal(
    classifyCandidates([row("a", "verified")], true).status,
    "conflict",
  );
});
test("identity input is bounded and normalized", () => {
  const identity = {
    provider: "example",
    namespace: "games",
    kind: "id",
    value: "  ABC  ",
  };
  assert.equal(parseIdentities({ identities: [identity] })?.[0].value, "abc");
  assert.equal(parseIdentities({ identities: Array(21).fill(identity) }), null);
  assert.equal(
    parseIdentities({ identities: [{ ...identity, provider: "bad!" }] }),
    null,
  );
});
import { handleRequest } from "../apps/api/src/handler.ts";
test("identity endpoint refuses unconfigured and insecure access", async () => {
  const path = "/api/v1/admin/identities/resolve";
  const local = await handleRequest(
    new Request(`http://localhost${path}`, { method: "POST" }),
    {},
  );
  assert.equal(local.status, 503);
  const remote = await handleRequest(
    new Request(`http://example.invalid${path}`, { method: "POST" }),
    {},
  );
  assert.equal(remote.status, 403);
});

import { createServer } from "node:http";
import { once } from "node:events";
test("authenticated lookup preserves provider and kind for official store identifiers", async () => {
  const actor = "00000000-0000-4000-8000-000000000001";
  const session = "00000000-0000-4000-8000-000000000002";
  const game = "00000000-0000-4000-8000-000000000003";
  const token = `fixture.${Buffer.from(JSON.stringify({ session_id: session })).toString("base64url")}.fixture`;
  const queries: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/auth/v1/user")
      return res.end(
        JSON.stringify({
          id: actor,
          email_confirmed_at: "2026-01-01T00:00:00Z",
        }),
      );
    if (url.pathname.endsWith("/admin_members"))
      return res.end(JSON.stringify([{ role: "super_admin" }]));
    if (url.pathname.endsWith("/admin_check")) return res.end("true");
    if (url.pathname.endsWith("/batch_identity_candidates")) {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const { p_identities } = JSON.parse(body);
        queries.push(body);
        res.end(
          JSON.stringify(
            p_identities.map(() => [
              { game_id: game, evidence_status: "verified" },
            ]),
          ),
        );
      });
      return;
    }
    if (url.pathname.endsWith("/external_identities")) {
      queries.push(url.search);
      return res.end(
        JSON.stringify([
          {
            game_id: game,
            evidence_status: "verified",
            valid_from: null,
            valid_until: null,
          },
        ]),
      );
    }
    res.statusCode = 404;
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const identities = ["steam", "epic", "xbox", "gog", "ea", "ubisoft"].map(
      (provider) => ({
        provider,
        namespace: `${provider}.product`,
        kind: "product_id",
        value: "12345",
      }),
    );
    const request = new Request(
      "http://localhost/api/v1/admin/identities/resolve",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: "http://localhost",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ identities }),
      },
    );
    const result = await handleRequest(request, {
      SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      SUPABASE_SECRET_KEY: "fixture-only",
    });
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.deepEqual(
      body.results.map((entry: { gameId: string }) => entry.gameId),
      identities.map(() => game),
    );
    assert.equal(queries.length, 1);
    assert.deepEqual(JSON.parse(queries[0]).p_identities, identities);
    const listing = await handleRequest(
      new Request(`http://localhost/api/v1/admin/games/${game}/identities`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
      {
        SUPABASE_URL: `http://127.0.0.1:${address.port}`,
        SUPABASE_SECRET_KEY: "fixture-only",
      },
    );
    assert.equal(listing.status, 200);
    assert.equal((await listing.json()).truncated, false);
    assert.equal(new URLSearchParams(queries[1]).get("game_id"), `eq.${game}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test("identity listing validates catalog UUID and requires authentication", async () => {
  const env = {
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  const path = "http://localhost/api/v1/admin/games";
  assert.equal(
    (await handleRequest(new Request(`${path}/invalid/identities`), env))
      .status,
    400,
  );
  assert.equal(
    (
      await handleRequest(
        new Request(`${path}/00000000-0000-4000-8000-000000000003/identities`),
        env,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await handleRequest(
        new Request(`${path}/00000000-0000-4000-8000-000000000003/identities`, {
          method: "POST",
        }),
        env,
      )
    ).status,
    405,
  );
});
test("GOG identity endpoint denies missing session and insecure transport", async () => {
  const path = "/api/v1/admin/identities/gog";
  const env = {
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  assert.equal(
    (
      await handleRequest(
        new Request(`http://localhost${path}`, { method: "POST" }),
        env,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await handleRequest(
        new Request(`http://example.invalid${path}`, { method: "POST" }),
        env,
      )
    ).status,
    403,
  );
});
test("identity review requires an authenticated session", async () => {
  const path = "/api/v1/admin/identities/review";
  const env = {
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  assert.equal(
    (
      await handleRequest(
        new Request(`http://localhost${path}`, { method: "POST" }),
        env,
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await handleRequest(
        new Request(`http://example.invalid${path}`, { method: "POST" }),
        env,
      )
    ).status,
    403,
  );
});
test("integration resolver rejects missing and malformed credentials without consuming them", async () => {
  const env = {
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  const url = "https://example.invalid/api/v1/integrations/identities/resolve";
  for (const authorization of ["", "Bearer kgdb_wrong", "Bearer kgsvc_bad"]) {
    const response = await handleRequest(
      new Request(url, {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      env,
    );
    assert.equal(response.status, 401);
  }
  assert.equal(
    (
      await handleRequest(
        new Request(
          "http://example.invalid/api/v1/integrations/identities/resolve",
          { method: "POST" },
        ),
        env,
      )
    ).status,
    403,
  );
});
test("integration credential management requires an admin session", async () => {
  const env = {
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  const response = await handleRequest(
    new Request("http://localhost/api/v1/admin/integration-credentials"),
    env,
  );
  assert.equal(response.status, 401);
});
test("integration resolution enforces credential result and quota before lookup", async () => {
  let decision = "allowed";
  let lookups = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname.endsWith("/consume_integration_credential"))
      return res.end(JSON.stringify(decision));
    if (url.pathname.endsWith("/batch_identity_candidates")) {
      lookups++;
      return res.end("[[]]");
    }
    res.statusCode = 404;
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const env = {
      SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      SUPABASE_SECRET_KEY: "fixture-only",
    };
    const request = () =>
      new Request("http://localhost/api/v1/integrations/identities/resolve", {
        method: "POST",
        headers: {
          Authorization: `Bearer kgsvc_${"a".repeat(43)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          identities: [
            {
              provider: "steam",
              namespace: "steam.app_id",
              kind: "app_id",
              value: "123",
            },
          ],
        }),
      });
    let response = await handleRequest(request(), env);
    assert.equal(response.status, 200);
    assert.equal(lookups, 1);
    decision = "limited";
    response = await handleRequest(request(), env);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "60");
    assert.equal(lookups, 1);
    decision = "denied";
    response = await handleRequest(request(), env);
    assert.equal(response.status, 401);
    assert.equal(lookups, 1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test("IGDB identity submission requires active administration", async () => {
  const env = {
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  const response = await handleRequest(
    new Request("http://localhost/api/v1/admin/identities/igdb", {
      method: "POST",
    }),
    env,
  );
  assert.equal(response.status, 401);
});
test("intake preview requires credential, rejects duplicates and makes no catalog writes", async () => {
  let auth = "allowed";
  const calls: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    calls.push(`${req.method} ${url.pathname}`);
    res.setHeader("Content-Type", "application/json");
    if (url.pathname.endsWith("/consume_integration_credential"))
      return res.end(JSON.stringify(auth));
    if (url.pathname.endsWith("/batch_identity_candidates"))
      return res.end("[[]]");
    res.statusCode = 404;
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const env = {
      SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      SUPABASE_SECRET_KEY: "fixture-only",
    };
    const identity = {
      provider: "igdb",
      namespace: "igdb.game_id",
      kind: "game_id",
      value: "123",
    };
    const request = (
      items: unknown[],
      authorization = `Bearer kgsvc_${"a".repeat(43)}`,
    ) =>
      new Request("http://localhost/api/v1/integrations/intake/preview", {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ items }),
      });
    const items = [{ clientId: "job_1", identity }];
    let response = await handleRequest(request(items), env);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).items, [
      {
        clientId: "job_1",
        identityStatus: "not_found",
        gameId: null,
        decision: "review_new",
      },
    ]);
    assert.ok(
      calls.every(
        (call) =>
          call.endsWith("/batch_identity_candidates") ||
          call.endsWith("/consume_integration_credential"),
      ),
    );
    const previous = calls.length;
    response = await handleRequest(
      request([...items, { clientId: "job_2", identity }]),
      env,
    );
    assert.equal(response.status, 400);
    assert.equal(calls.length, previous);
    response = await handleRequest(request(items, ""), env);
    assert.equal(response.status, 401);
    auth = "limited";
    response = await handleRequest(request(items), env);
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "60");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test("intake field comparison only reads published metadata for verified identities", async () => {
  let metadata: unknown = {
    revisionId: "revision",
    data: {
      originalTitle: "Original",
      gameType: "game",
      credits: [
        {
          organizationId: "00000000-0000-4000-8000-000000000011",
          role: "developer",
          releaseId: null,
          region: null,
        },
      ],
      releases: [{ platformId: "00000000-0000-4000-8000-000000000012" }],
      localizations: [
        {
          language: "en",
          title: "Name",
          summary: "Summary",
          description: "Old",
          storyline: "Original story",
        },
      ],
    },
  };
  let identityStatus = "verified";
  const calls: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    calls.push(`${req.method} ${url.pathname}`);
    res.setHeader("Content-Type", "application/json");
    if (url.pathname.endsWith("/consume_integration_credential"))
      return res.end('"allowed"');
    if (url.pathname.endsWith("/batch_identity_candidates"))
      return res.end(
        JSON.stringify([
          [
            {
              game_id: "00000000-0000-4000-8000-000000000003",
              evidence_status: identityStatus,
            },
          ],
        ]),
      );
    if (url.pathname.endsWith("/batch_published_metadata"))
      return res.end(
        JSON.stringify({ "00000000-0000-4000-8000-000000000003": metadata }),
      );
    res.statusCode = 404;
    res.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const env = {
      SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      SUPABASE_SECRET_KEY: "fixture-only",
    };
    const request = () =>
      new Request("http://localhost/api/v1/integrations/intake/preview", {
        method: "POST",
        headers: {
          Authorization: `Bearer kgsvc_${"a".repeat(43)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          items: [
            {
              clientId: "job",
              identity: {
                provider: "igdb",
                namespace: "igdb.game_id",
                kind: "game_id",
                value: "12",
              },
              proposal: {
                originalTitle: "Changed",
                gameType: "game",
                credits: [
                  {
                    organizationId: "00000000-0000-4000-8000-000000000011",
                    role: "developer",
                    releaseId: null,
                    region: null,
                  },
                  {
                    organizationId: "00000000-0000-4000-8000-000000000011",
                    role: "developer",
                    releaseId: null,
                    region: "US",
                  },
                ],
                platformIds: [
                  "00000000-0000-4000-8000-000000000012",
                  "00000000-0000-4000-8000-000000000013",
                ],
                localizations: [
                  {
                    language: "en",
                    title: "Name",
                    description: "New",
                    storyline: "  New story\n  ",
                  },
                  {
                    language: "es",
                    summary: `  ${"Resumen".repeat(100)}  `,
                    storyline: null,
                  },
                ],
              },
            },
          ],
        }),
      });
    let response = await handleRequest(request(), env);
    assert.equal(response.status, 200);
    let item = (await response.json()).items[0];
    assert.equal(item.comparison.revisionId, "revision");
    assert.deepEqual(
      item.comparison.fields.map(
        (field: { changed: boolean }) => field.changed,
      ),
      [true, false],
    );
    assert.deepEqual(item.comparison.localizedFields, [
      {
        language: "en",
        field: "title",
        current: "Name",
        proposed: "Name",
        changed: false,
      },
      {
        language: "en",
        field: "description",
        current: "Old",
        proposed: "New",
        changed: true,
      },
      {
        language: "en",
        field: "storyline",
        current: "Original story",
        proposed: "  New story\n  ",
        changed: true,
      },
      {
        language: "es",
        field: "summary",
        current: null,
        proposed: `  ${"Resumen".repeat(100)}  `,
        changed: true,
      },
      {
        language: "es",
        field: "storyline",
        current: null,
        proposed: null,
        changed: false,
      },
    ]);
    assert.deepEqual(
      item.comparison.credits.map(
        (credit: { present: boolean }) => credit.present,
      ),
      [true, false],
    );
    assert.deepEqual(
      item.comparison.platforms.map(
        (platform: { present: boolean }) => platform.present,
      ),
      [true, false],
    );
    metadata = null;
    response = await handleRequest(request(), env);
    item = (await response.json()).items[0];
    assert.equal(item.comparison.status, "unavailable");
    const before = calls.filter((call) =>
      call.endsWith("/batch_published_metadata"),
    ).length;
    identityStatus = "in_review";
    response = await handleRequest(request(), env);
    item = (await response.json()).items[0];
    assert.equal(item.comparison.status, "unavailable");
    assert.equal(
      calls.filter((call) => call.endsWith("/batch_published_metadata")).length,
      before,
    );
    assert.ok(
      !calls.some((call) =>
        /admin_game_metadata|save_game_metadata/.test(call),
      ),
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test("entity proposals reject invalid and duplicate identities before lookup", async () => {
  const env = {
    SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  const id = "00000000-0000-4000-8000-000000000012";
  const identity = {
    provider: "igdb",
    namespace: "igdb.game_id",
    kind: "game_id",
    value: "12",
  };
  for (const proposal of [
    { platformIds: [id, id] },
    { platformIds: ["not-a-uuid"] },
    { credits: [{ organizationId: id, role: "developer" }] },
    {
      credits: [
        { organizationId: id, role: "invented", releaseId: null, region: null },
      ],
    },
  ]) {
    const request = new Request(
      "http://localhost/api/v1/integrations/intake/preview",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ clientId: "job", identity, proposal }],
        }),
      },
    );
    assert.equal((await handleRequest(request, env)).status, 400);
  }
});

test("twenty preview proposals share one lookup batch and one read per matched game", async () => {
  const game = "00000000-0000-4000-8000-000000000003";
  const items = Array.from({ length: 20 }, (_, index) => ({
    clientId: "item_" + index,
    identity: {
      provider: "fixture",
      namespace: "product",
      kind: "id",
      value: "x".repeat(220) + index,
    },
    proposal: { originalTitle: "Title " + index },
  }));
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    const path = req.url!.split("/").pop()!;
    calls.push(path);
    res.setHeader("Content-Type", "application/json");
    let body = "";
    for await (const chunk of req) body += chunk;
    if (path === "consume_integration_credential") return res.end('"allowed"');
    if (path === "batch_identity_candidates") {
      assert.deepEqual(
        JSON.parse(body).p_identities,
        items.map((item) => item.identity),
      );
      return res.end(
        JSON.stringify(
          items.map((_, i) =>
            i === 19 ? [] : [{ game_id: game, evidence_status: "verified" }],
          ),
        ),
      );
    }
    if (path === "batch_published_metadata") {
      assert.deepEqual(JSON.parse(body).p_games, [game]);
      return res.end(
        JSON.stringify({
          [game]: {
            revisionId: "approved",
            data: { originalTitle: "Title 0" },
          },
        }),
      );
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await handleRequest(
      new Request("http://localhost/api/v1/integrations/intake/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer kgsvc_" + "a".repeat(43),
        },
        body: JSON.stringify({ items }),
      }),
      {
        SUPABASE_URL: "http://127.0.0.1:" + address.port,
        SUPABASE_SECRET_KEY: "fixture-only",
      },
    );
    assert.equal(response.status, 200);
    const result = await response.json();
    for (const [i, item] of items.entries()) {
      const output = result.items[i];
      assert.equal(output.clientId, item.clientId);
      assert.equal(
        output.decision,
        i === 19 ? "review_new" : "review_existing",
      );
      if (i !== 19) assert.equal(output.comparison.fields[0].changed, i !== 0);
    }
    assert.deepEqual(calls, [
      "consume_integration_credential",
      "batch_identity_candidates",
      "batch_published_metadata",
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
