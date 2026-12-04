import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { verifyAdmin } from "./admin-access.ts";
import { hashApiKey } from "./api-keys.ts";
import { readJsonObject } from "./request-body.ts";
import type { ApiEnvironment } from "./handler.ts";
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export async function integrationCredentials(
  request: Request,
  env: ApiEnvironment,
) {
  if (!["GET", "POST", "DELETE"].includes(request.method))
    return reply({ error: "Method not allowed." }, 405);
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY)
    return reply({ error: "Credential service unavailable." }, 503);
  try {
    const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { retry: false },
    });
    const access = await verifyAdmin(client, request);
    if (access instanceof Response) return access;
    if (!access.superAdmin)
      return reply({ error: "Super Admin permission required." }, 403);
    let body: Record<string, unknown> = {};
    if (request.method !== "GET") {
      const parsed = await readJsonObject(request);
      if (parsed instanceof Response) return parsed;
      body = parsed;
    }
    const creating = request.method === "POST",
      revoking = request.method === "DELETE";
    if (
      (creating &&
        (![
          ["expiresAt", "name", "reason"].join(","),
          ["expiresAt", "name", "reason", "scope"].join(","),
          ["expiresAt", "name", "reason", "scopes"].join(","),
        ].includes(Object.keys(body).sort().join(",")) ||
          (body.scopes !== undefined &&
            (!Array.isArray(body.scopes) ||
              body.scope !== undefined ||
              body.scopes.length < 1 ||
              body.scopes.length > 3 ||
              new Set(body.scopes).size !== body.scopes.length ||
              body.scopes.some(
                (scope) =>
                  scope !== "identity:resolve" &&
                  scope !== "intake:text" &&
                  scope !== "catalog:write",
              ))) ||
          (body.scope !== undefined &&
            body.scope !== "identity:resolve" &&
            body.scope !== "intake:text" &&
            body.scope !== "catalog:write") ||
          typeof body.name !== "string" ||
          !body.name.trim() ||
          body.name.length > 80 ||
          /[\p{Cc}\p{Cf}<>]/u.test(body.name) ||
          (body.expiresAt !== null &&
            (typeof body.expiresAt !== "string" ||
              !Number.isFinite(Date.parse(body.expiresAt)))))) ||
      (revoking &&
        (Object.keys(body).sort().join(",") !== "id,reason" ||
          typeof body.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
            body.id,
          ))) ||
      ((creating || revoking) &&
        (typeof body.reason !== "string" ||
          !body.reason.trim() ||
          body.reason.length > 2000))
    )
      return reply({ error: "Invalid credential request." }, 400);
    const key = creating
      ? `kgsvc_${randomBytes(32).toString("base64url")}`
      : null;
    const scopes = Array.isArray(body.scopes)
      ? body.scopes
      : [body.scope ?? "identity:resolve"];
    if (creating && scopes.includes("catalog:write")) {
      const created = await client.rpc("create_catalog_scoped_credential", {
        p_actor: access.actor,
        p_session: access.sessionId,
        p_name: body.name,
        p_hash: hashApiKey(key!),
        p_prefix: key!.slice(0, 13),
        p_expires: body.expiresAt,
        p_reason: body.reason,
        p_identity: scopes.includes("identity:resolve"),
        p_text: scopes.includes("intake:text"),
      });
      if (created.error)
        return reply(
          { error: "Credential operation unavailable." },
          created.error.code === "22023" ? 400 : 503,
        );
      return reply({ ...created.data, key }, 201);
    }
    if (creating && (scopes.length === 2 || scopes[0] === "intake:text")) {
      const created = await client.rpc(
        scopes.length === 2
          ? "create_multi_scope_credential"
          : "create_text_transfer_credential",
        {
          p_actor: access.actor,
          p_session: access.sessionId,
          p_name: body.name,
          p_hash: hashApiKey(key!),
          p_prefix: key!.slice(0, 13),
          p_expires: body.expiresAt,
          p_reason: body.reason,
        },
      );
      if (created.error)
        return reply(
          { error: "Credential operation unavailable." },
          created.error.code === "22023" ? 400 : 503,
        );
      return reply({ ...created.data, key }, 201);
    }
    const result = await client.rpc("manage_integration_credential", {
      p_actor: access.actor,
      p_session: access.sessionId,
      p_action: creating ? "create" : revoking ? "revoke" : "list",
      p_id: revoking ? body.id : null,
      p_name: creating ? body.name : null,
      p_hash: key ? hashApiKey(key) : null,
      p_prefix: key?.slice(0, 13) ?? null,
      p_expires: creating ? body.expiresAt : null,
      p_reason: creating || revoking ? body.reason : null,
    });
    if (result.error)
      return reply(
        { error: "Credential operation unavailable." },
        result.error.code === "22023" ? 400 : 503,
      );
    return reply(key ? { ...result.data, key } : result.data, key ? 201 : 200);
  } catch {
    return reply({ error: "Credential operation unavailable." }, 503);
  }
}
