import { createClient } from "@supabase/supabase-js";
import { hashApiKey } from "./api-keys.ts";
import { readJsonObject } from "./request-body.ts";
import type { ApiEnvironment } from "./handler.ts";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export async function integrationGameDraft(
  request: Request,
  env: ApiEnvironment,
) {
  if (request.method !== "POST")
    return reply({ error: "Method not allowed." }, 405);
  if (new URL(request.url).search)
    return reply({ error: "Unexpected parameters." }, 400);
  const key = request.headers
    .get("authorization")
    ?.match(/^Bearer (kgsvc_[A-Za-z0-9_-]{43})$/)?.[1];
  if (!key) return reply({ error: "Integration credential required." }, 401);
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY)
    return reply({ error: "Catalog service unavailable." }, 503);
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    db: { retry: false },
  });
  try {
    const consumed = await client.rpc("consume_integration_credential", {
      p_hash: hashApiKey(key),
      p_scope: "catalog:write",
    });
    if (consumed.error)
      return reply({ error: "Credential verification unavailable." }, 503);
    if (consumed.data === "limited")
      return Response.json(
        { error: "Rate limit reached." },
        {
          status: 429,
          headers: { "Retry-After": "60", "Cache-Control": "no-store" },
        },
      );
    if (consumed.data !== "allowed")
      return reply(
        { error: "Integration credential invalid or revoked." },
        401,
      );
    const body = await readJsonObject(request);
    if (body instanceof Response) return body;
    if (
      Object.keys(body).sort().join(",") !== "clientId,data" ||
      typeof body.clientId !== "string" ||
      !uuid.test(body.clientId) ||
      !body.data ||
      typeof body.data !== "object" ||
      Array.isArray(body.data)
    )
      return reply({ error: "Invalid draft request." }, 400);
    const result = await client.rpc("integration_create_game_draft", {
      p_hash: hashApiKey(key),
      p_client: body.clientId,
      p_data: body.data,
    });
    if (result.error)
      return reply(
        {
          error:
            result.error.code === "23505"
              ? "Existing game, identity or conflicting request requires review."
              : "Draft request failed.",
        },
        result.error.code === "23505"
          ? 409
          : result.error.code === "22023"
            ? 400
            : 503,
      );
    if (result.data?.status === "denied")
      return reply(
        { error: "Integration credential invalid or revoked." },
        401,
      );
    if (
      !["created", "existing"].includes(result.data?.status) ||
      typeof result.data?.gameId !== "string" ||
      !uuid.test(result.data.gameId)
    )
      return reply({ error: "Catalog service unavailable." }, 503);
    return reply(result.data, result.data.status === "created" ? 201 : 200);
  } catch {
    return reply({ error: "Catalog service unavailable." }, 503);
  }
}
