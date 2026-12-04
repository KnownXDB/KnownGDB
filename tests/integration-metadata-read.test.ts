import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { handleRequest } from "../apps/api/src/handler.ts";

test("integration metadata reads require scoped credentials and preserve the complete revision", async () => {
  let permission = "denied",
    state = "ok",
    reads = 0;
  const text = "  full text 😀\n".repeat(10000);
  const backend = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url?.endsWith("/consume_integration_credential"))
      return res.end(JSON.stringify(permission));
    if (req.url?.endsWith("/integration_read_game_metadata")) {
      reads++;
      return res.end(
        JSON.stringify({
          status: state,
          revision: {
            id: "00000000-0000-4000-8000-000000000002",
            data: { localizations: [{ description: text }] },
          },
          approvedRevisionId: null,
          baseline: null,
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
  const url =
    "http://localhost/api/v1/integrations/games/00000000-0000-4000-8000-000000000001/metadata";
  const request = (
    target = url,
    authorization = `Bearer kgsvc_${"a".repeat(43)}`,
  ) => new Request(target, { headers: { Authorization: authorization } });
  try {
    assert.equal((await handleRequest(request(url, ""), env)).status, 401);
    assert.equal((await handleRequest(request(), env)).status, 401);
    assert.equal(reads, 0);
    permission = "limited";
    assert.equal((await handleRequest(request(), env)).status, 429);
    permission = "allowed";
    state = "denied";
    assert.equal((await handleRequest(request(), env)).status, 401);
    state = "not_found";
    assert.equal((await handleRequest(request(), env)).status, 404);
    state = "ok";
    const response = await handleRequest(request(), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(
      (await response.json()).revision.data.localizations[0].description,
      text,
    );
    assert.equal(
      (await handleRequest(request(`${url}?extra=1`), env)).status,
      400,
    );
  } finally {
    backend.closeAllConnections();
    await new Promise<void>((resolve) => backend.close(() => resolve()));
  }
});
