import { createClient } from "@supabase/supabase-js";
import { hashApiKey } from "./api-keys.ts";
import type { ApiEnvironment } from "./handler.ts";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = (
  data: unknown,
  status = 200,
  extra: Record<string, string> = {},
) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });

export async function integrationMetadataRead(
  request: Request,
  env: ApiEnvironment,
  gameId: string,
) {
  if (request.method !== "GET")
    return reply({ error: "Method not allowed." }, 405);
  if (new URL(request.url).search || !uuid.test(gameId))
    return reply({ error: "Invalid request." }, 400);
  const key = request.headers
    .get("authorization")
    ?.match(/^Bearer (kgsvc_[A-Za-z0-9_-]{43})$/)?.[1];
  if (!key) return reply({ error: "Integration credential required." }, 401);
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY)
    return reply({ error: "Catalog service unavailable." }, 503);
  try {
    const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { retry: false },
    });
    const hash = hashApiKey(key);
    const consumed = await client.rpc("consume_integration_credential", {
      p_hash: hash,
      p_scope: "catalog:write",
    });
    if (consumed.error)
      return reply({ error: "Credential verification unavailable." }, 503);
    if (consumed.data === "limited")
      return reply({ error: "Rate limit reached." }, 429, {
        "Retry-After": "60",
      });
    if (consumed.data !== "allowed")
      return reply(
        { error: "Integration credential invalid or revoked." },
        401,
      );
    const result = await client.rpc("integration_read_game_metadata", {
      p_hash: hash,
      p_game: gameId,
    });
    if (result.error || !result.data || typeof result.data !== "object")
      return reply({ error: "Metadata unavailable." }, 503);
    if (result.data.status === "denied")
      return reply(
        { error: "Integration credential invalid or revoked." },
        401,
      );
    if (result.data.status === "not_found")
      return reply({ error: "Game not found." }, 404);
    if (result.data.status !== "ok")
      return reply({ error: "Metadata unavailable." }, 503);
    return reply({
      revision: result.data.revision,
      approvedRevisionId: result.data.approvedRevisionId,
      baseline: result.data.baseline,
    });
  } catch {
    return reply({ error: "Metadata unavailable." }, 503);
  }
}
