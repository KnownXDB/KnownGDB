import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { handleRequest } from "../apps/api/src/handler.ts";
import { createApiServer } from "../apps/api/src/node-adapter.ts";

test("staged metadata is verified and saved without truncating long Unicode text", async () => {
  const text = "  línea 😀\n".repeat(100000);
  const data = {
    primaryLanguage: "en",
    originalTitle: "Fixture",
    gameType: "game",
    localizations: [
      {
        language: "en",
        title: "Fixture",
        summary: text,
        description: text,
        storyline: text,
        aliases: [],
      },
    ],
    credits: [],
    releases: [],
    languages: [],
    classifications: [],
  };
  const content = JSON.stringify(data);
  const transfer = {
    status: "complete",
    content,
    byteLength: Buffer.byteLength(content),
    sha256: createHash("sha256").update(content).digest("hex"),
  };
  let staged: Record<string, unknown> = transfer;
  let saved: Record<string, any> | null = null;
  let saves = 0;
  const backend = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url?.endsWith("/consume_integration_credential"))
      return res.end('"allowed"');
    if (req.url?.endsWith("/integration_read_metadata_transfer"))
      return res.end(JSON.stringify(staged));
    if (req.url?.endsWith("/integration_save_metadata")) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      saved = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      saves++;
      return res.end(
        JSON.stringify({
          status: "created",
          revisionId: "00000000-0000-4000-8000-000000000004",
        }),
      );
    }
    res.statusCode = 404;
    res.end("{}");
  });
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  const address = backend.address();
  assert.ok(address && typeof address !== "string");
  const env = {
    SUPABASE_URL: `http://127.0.0.1:${address.port}`,
    SUPABASE_SECRET_KEY: "fixture-only",
  };
  const request = (override: Record<string, unknown> = {}) =>
    new Request("http://localhost/api/v1/integrations/metadata/revisions", {
      method: "POST",
      headers: {
        Authorization: `Bearer kgsvc_${"a".repeat(43)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clientId: "00000000-0000-4000-8000-000000000001",
        gameId: "00000000-0000-4000-8000-000000000002",
        expectedRevisionId: null,
        transferId: "00000000-0000-4000-8000-000000000003",
        source: "Fixture source",
        confidence: 0.8,
        reason: "Fixture",
        ...override,
      }),
    });
  try {
    assert.ok(Buffer.byteLength(content) > 1024 * 1024);
    assert.equal((await handleRequest(request(), env)).status, 201);
    assert.equal((saved as any).p_data.localizations[0].summary, text);
    assert.equal((saved as any).p_data.localizations[0].description, text);
    assert.equal((saved as any).p_data.localizations[0].storyline, text);
    assert.equal(saves, 1);
    staged = { ...transfer, sha256: "0".repeat(64) };
    assert.equal((await handleRequest(request(), env)).status, 503);
    assert.equal(saves, 1);
    staged = { status: "unavailable" };
    assert.equal((await handleRequest(request(), env)).status, 409);
    assert.equal(saves, 1);
    staged = { status: "denied" };
    assert.equal((await handleRequest(request(), env)).status, 401);
    assert.equal(saves, 1);
    assert.equal((await handleRequest(request({ data: {} }), env)).status, 400);
    assert.equal((await handleRequest(request({ data }), env)).status, 413);
    assert.equal(saves, 1);
    staged = transfer;
    const api = createApiServer(env);
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    try {
      const local = api.address();
      assert.ok(local && typeof local !== "string");
      const envelope = request();
      const result = await fetch(
        `http://127.0.0.1:${local.port}/api/v1/integrations/metadata/revisions`,
        {
          method: "POST",
          headers: envelope.headers,
          body: await envelope.text(),
        },
      );
      assert.equal(result.status, 201);
      assert.equal((saved as any).p_data.localizations[0].description, text);
      assert.equal(saves, 2);
    } finally {
      api.closeAllConnections();
      await new Promise<void>((resolve) => api.close(() => resolve()));
    }
  } finally {
    backend.closeAllConnections();
    await new Promise<void>((resolve) => backend.close(() => resolve()));
  }
});
