import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { hashApiKey } from "./api-keys.ts";
import { metadataBodyLimit, validateMetadata } from "./game-metadata.ts";
import { readJsonObject } from "./request-body.ts";
import type { ApiEnvironment } from "./handler.ts";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export async function integrationMetadataRevision(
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
    const body = await readJsonObject(request, metadataBodyLimit);
    if (body instanceof Response) return body;
    const keys = Object.keys(body).sort().join(",");
    const staged =
      keys ===
      "clientId,confidence,expectedRevisionId,gameId,reason,source,transferId";
    if (
      (!staged &&
        keys !==
          "clientId,confidence,data,expectedRevisionId,gameId,reason,source") ||
      (staged &&
        (typeof body.transferId !== "string" || !uuid.test(body.transferId))) ||
      typeof body.clientId !== "string" ||
      !uuid.test(body.clientId) ||
      typeof body.gameId !== "string" ||
      !uuid.test(body.gameId) ||
      (body.expectedRevisionId !== null &&
        (typeof body.expectedRevisionId !== "string" ||
          !uuid.test(body.expectedRevisionId))) ||
      typeof body.source !== "string" ||
      !body.source.trim() ||
      body.source.length > 2000 ||
      body.source !== body.source.trim() ||
      /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(
        body.source,
      ) ||
      typeof body.reason !== "string" ||
      !body.reason.trim() ||
      body.reason.length > 2000 ||
      body.reason !== body.reason.trim() ||
      /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(
        body.reason,
      ) ||
      typeof body.confidence !== "number" ||
      !Number.isFinite(body.confidence) ||
      body.confidence < 0 ||
      body.confidence > 1 ||
      Math.abs(body.confidence * 1000 - Math.round(body.confidence * 1000)) >
        1e-8
    )
      return reply({ error: "Invalid revision request." }, 400);
    let input = body.data;
    if (staged) {
      const transfer = await client.rpc("integration_read_metadata_transfer", {
        p_hash: hashApiKey(key),
        p_transfer: body.transferId,
      });
      if (transfer.error)
        return reply({ error: "Transfer verification unavailable." }, 503);
      if (transfer.data?.status === "denied")
        return reply(
          {
            error:
              "Integration credential invalid or missing transfer permission.",
          },
          401,
        );
      if (transfer.data?.status === "unavailable")
        return reply(
          { error: "Completed transfer unavailable or expired." },
          409,
        );
      const value = transfer.data;
      if (
        value?.status !== "complete" ||
        typeof value.content !== "string" ||
        !value.content.isWellFormed() ||
        !Number.isSafeInteger(value.byteLength) ||
        value.byteLength < 0 ||
        value.byteLength > 67108864 ||
        typeof value.sha256 !== "string" ||
        !/^[0-9a-f]{64}$/.test(value.sha256) ||
        Buffer.byteLength(value.content, "utf8") !== value.byteLength ||
        createHash("sha256").update(value.content, "utf8").digest("hex") !==
          value.sha256
      )
        return reply({ error: "Transfer integrity verification failed." }, 503);
      try {
        input = JSON.parse(value.content);
      } catch {
        return reply(
          { error: "Transfer does not contain a metadata document." },
          400,
        );
      }
    }
    let data;
    try {
      data = validateMetadata(input);
      if (!isDeepStrictEqual(data, input)) throw Error();
    } catch {
      return reply(
        { error: "Invalid or noncanonical metadata; no values were changed." },
        400,
      );
    }
    const result = await client.rpc("integration_save_metadata", {
      p_hash: hashApiKey(key),
      p_client: body.clientId,
      p_game: body.gameId,
      p_expected: body.expectedRevisionId,
      p_data: data,
      p_source: body.source,
      p_confidence: body.confidence,
      p_reason: body.reason,
    });
    if (result.error)
      return reply(
        {
          error: ["23505", "40001"].includes(result.error.code)
            ? "Revision conflict requires review."
            : "Revision request failed.",
        },
        ["23505", "40001"].includes(result.error.code)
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
      typeof result.data?.revisionId !== "string" ||
      !uuid.test(result.data.revisionId)
    )
      return reply({ error: "Catalog service unavailable." }, 503);
    return reply(result.data, result.data.status === "created" ? 201 : 200);
  } catch {
    return reply({ error: "Catalog service unavailable." }, 503);
  }
}
