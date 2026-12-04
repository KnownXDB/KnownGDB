import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { handleRequest } from "../apps/api/src/handler.ts";

test("integration metadata preserves long text, requires permission and rejects implicit changes", async () => {
  let allow = false,
    received: Record<string, any> | null = null,
    conflict = false;
  const backend = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url?.endsWith("/consume_integration_credential"))
      return res.end(JSON.stringify(allow ? "allowed" : "denied"));
    if (req.url?.endsWith("/integration_save_metadata")) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      received = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (conflict) {
        res.statusCode = 409;
        return res.end(JSON.stringify({ code: "40001" }));
      }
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
  const long = "  línea 😀\n".repeat(5000);
  const data = {
    primaryLanguage: "en",
    originalTitle: "Fixture",
    gameType: "game",
    localizations: [
      {
        language: "en",
        title: "Fixture",
        summary: long,
        description: long,
        aliases: [],
      },
    ],
    credits: [],
    releases: [],
    languages: [],
    classifications: [],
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
        data,
        source: "Fixture source",
        confidence: 0.8,
        reason: "Fixture",
        ...override,
      }),
    });
  try {
    assert.equal((await handleRequest(request(), env)).status, 401);
    assert.equal(received, null);
    allow = true;
    assert.equal((await handleRequest(request(), env)).status, 201);
    assert.equal((received as any).p_data.localizations[0].description, long);
    const altered = {
      ...data,
      localizations: [{ ...data.localizations[0], title: " Fixture " }],
    };
    assert.equal(
      (await handleRequest(request({ data: altered }), env)).status,
      400,
    );
    received = null;
    const oversized = {
      ...data,
      localizations: [
        { ...data.localizations[0], description: "x".repeat(1024 * 1024) },
      ],
    };
    assert.equal(
      (await handleRequest(request({ data: oversized }), env)).status,
      413,
    );
    assert.equal(received, null);
    conflict = true;
    assert.equal((await handleRequest(request(), env)).status, 409);
  } finally {
    backend.closeAllConnections();
    await new Promise<void>((resolve) => backend.close(() => resolve()));
  }
});
