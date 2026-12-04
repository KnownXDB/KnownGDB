import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { handleRequest } from "../apps/api/src/handler.ts";

test("integration draft requires scoped credential and maps conflicts", async () => {
  let allow = false,
    calls = 0,
    conflict = false;
  const backend = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url?.endsWith("/consume_integration_credential"))
      return res.end(JSON.stringify(allow ? "allowed" : "denied"));
    if (req.url?.endsWith("/integration_create_game_draft")) {
      calls++;
      if (conflict) {
        res.statusCode = 409;
        return res.end(JSON.stringify({ code: "23505" }));
      }
      return res.end(
        JSON.stringify({
          status: "created",
          gameId: "00000000-0000-4000-8000-000000000003",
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
  const request = () =>
    new Request("http://localhost/api/v1/integrations/games/drafts", {
      method: "POST",
      headers: {
        Authorization: `Bearer kgsvc_${"a".repeat(43)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        clientId: "00000000-0000-4000-8000-000000000002",
        data: { title: "Fixture" },
      }),
    });
  try {
    assert.equal((await handleRequest(request(), env)).status, 401);
    assert.equal(calls, 0);
    allow = true;
    assert.equal((await handleRequest(request(), env)).status, 201);
    assert.equal(calls, 1);
    conflict = true;
    assert.equal((await handleRequest(request(), env)).status, 409);
  } finally {
    backend.closeAllConnections();
    await new Promise<void>((resolve) => backend.close(() => resolve()));
  }
});
