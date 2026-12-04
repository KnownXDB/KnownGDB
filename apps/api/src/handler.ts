import { integrationMetadataRevision } from "./integration-metadata-revision.ts";
import { integrationMetadataRead } from "./integration-metadata-read.ts";
import { integrationGameDraft } from "./integration-game-draft.ts";
import { textTransferRequest } from "./text-transfer.ts";
import { termIdentityRequest } from "./term-identities.ts";
import { previewIntake } from "./intake-preview.ts";
import { integrationCredentials } from "./integration-credentials.ts";
import {
  resolveIdentities,
  gameIdentities,
  isGameIdentitiesRoute,
  recordGogIdentity,
  recordIgdbIdentity,
  reviewExternalIdentity,
} from "./identity-resolution.ts";
import { catalogArtwork } from "./catalog-artwork.ts";
import { catalogCovers } from "./catalog-covers.ts";
import { catalogHome } from "./catalog-home.ts";
import { catalogSearch } from "./catalog-search.ts";
import { catalogGame, isCatalogGameRoute } from "./catalog-game.ts";
import { catalogFeaturedArtwork } from "./catalog-featured.ts";
import { administrativeGames } from "./games.ts";
import {
  apiKeysRequest,
  keyPath,
  consumerPath,
  verifyConsumerKey,
} from "./api-keys.ts";
import { isMetadataRoute, metadataRequest } from "./game-metadata.ts";
import { isSubmissionRoute, submissionRequest } from "./submissions.ts";
import { createClient } from "@supabase/supabase-js";
import { assetRoles, type GameSummary } from "@knowngdb/contracts";
import { creditOptions } from "./asset-policy.ts";
import { accountPaths, accountRequest } from "./account.ts";
import { withSession } from "./session.ts";
import { isVersionRoute, versionRequest } from "./versions.ts";
import { isDeliveryRoute, deliveryRequest } from "./asset-delivery.ts";
import { isSteamConfirmRoute, isSteamPreviewRoute } from "./steam.ts";
import { steamConfirmRequest, steamPreviewRequest } from "./steam-preview.ts";
import { isXboxConfirmRoute, isXboxPreviewRoute } from "./xbox.ts";
import { xboxConfirmRequest, xboxPreviewRequest } from "./xbox-preview.ts";
import { isEpicConfirmRoute, isEpicPreviewRoute } from "./epic.ts";
import { epicConfirmRequest, epicPreviewRequest } from "./epic-preview.ts";
import { isEAConfirmRoute, isEAPreviewRoute } from "./ea.ts";
import { eaConfirmRequest, eaPreviewRequest } from "./ea-preview.ts";
import { isUbisoftConfirmRoute, isUbisoftPreviewRoute } from "./ubisoft.ts";
import {
  ubisoftConfirmRequest,
  ubisoftPreviewRequest,
} from "./ubisoft-preview.ts";
import {
  isPlayStationConfirmRoute,
  isPlayStationPreviewRoute,
} from "./playstation.ts";
import {
  playStationConfirmRequest,
  playStationPreviewRequest,
} from "./playstation-preview.ts";

export interface ApiEnvironment {
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
  ACCOUNT_RECOVERY_URL?: string;
  SESSION_SECRET?: string;
  R2_ACCOUNT_ID?: string;
  R2_BUCKET?: string;
  R2_READ_ACCESS_KEY_ID?: string;
  R2_READ_SECRET_ACCESS_KEY?: string;
  R2_UPLOAD_ACCESS_KEY_ID?: string;
  R2_UPLOAD_SECRET_ACCESS_KEY?: string;
}
const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
export async function handleRequest(
  request: Request,
  env: ApiEnvironment = process.env,
): Promise<Response> {
  const requestUrl = new URL(request.url);
  const path = requestUrl.pathname;
  if (
    (path === keyPath ||
      path === consumerPath ||
      path.startsWith("/api/v1/integrations/") ||
      accountPaths.includes(path) ||
      path.startsWith("/api/v1/admin/") ||
      isSubmissionRoute(path)) &&
    requestUrl.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(requestUrl.hostname)
  )
    return reply({ error: "HTTPS is required for account access." }, 403);
  if (
    path === keyPath ||
    [
      "/api/v1/account/profile",
      "/api/v1/account/session",
      "/api/v1/account/logout",
      "/api/v1/admin/session",
    ].includes(path) ||
    path === "/api/v1/admin/integration-credentials" ||
    path === "/api/v1/admin/term-identities" ||
    path === "/api/v1/admin/games" ||
    path === "/api/v1/admin/identities/resolve" ||
    isGameIdentitiesRoute(path) ||
    path === "/api/v1/admin/identities/gog" ||
    path === "/api/v1/admin/identities/igdb" ||
    path === "/api/v1/admin/identities/review" ||
    path.startsWith("/api/v1/admin/store/") ||
    (isMetadataRoute(path) && path.startsWith("/api/v1/admin/")) ||
    isSubmissionRoute(path) ||
    ((isVersionRoute(path) || isDeliveryRoute(path)) &&
      path.startsWith("/api/v1/admin/"))
  )
    return withSession(request, env, (authenticated) =>
      routeRequest(authenticated, env),
    );
  return routeRequest(request, env);
}
async function routeRequest(
  request: Request,
  env: ApiEnvironment,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/api/v1/catalog/covers")
    return catalogCovers(request, env);
  if (url.pathname === "/api/v1/catalog/artwork")
    return catalogArtwork(request, env);
  if (url.pathname === "/api/v1/catalog/home") return catalogHome(request, env);
  if (url.pathname === "/api/v1/catalog/search")
    return catalogSearch(request, env);
  if (isCatalogGameRoute(url.pathname)) return catalogGame(request, env);
  if (url.pathname === "/api/v1/catalog/featured-artwork")
    return catalogFeaturedArtwork(request, env);
  if (
    [
      "/api/v1/admin/term-identities",
      "/api/v1/integrations/term-identities/resolve",
    ].includes(url.pathname)
  )
    return termIdentityRequest(request, env);
  if (url.pathname === "/api/v1/admin/integration-credentials")
    return integrationCredentials(request, env);
  if (url.pathname === "/api/v1/integrations/text-transfer")
    return textTransferRequest(request, env);
  if (url.pathname === "/api/v1/integrations/metadata/revisions")
    return integrationMetadataRevision(request, env);
  const integrationMetadata =
    /^\/api\/v1\/integrations\/games\/([^/]+)\/metadata$/.exec(url.pathname);
  if (integrationMetadata)
    return integrationMetadataRead(request, env, integrationMetadata[1]);
  if (url.pathname === "/api/v1/integrations/games/drafts")
    return integrationGameDraft(request, env);
  if (url.pathname === "/api/v1/integrations/intake/preview")
    return previewIntake(request, env);
  if (url.pathname === "/api/v1/integrations/identities/resolve")
    return resolveIdentities(request, env);
  if (url.pathname === keyPath) return apiKeysRequest(request, env);
  if (url.pathname === consumerPath) {
    const denied = await verifyConsumerKey(request, env);
    if (denied) return denied;
    url.pathname = "/api/v1/games";
    return routeRequest(new Request(url, request), env);
  }
  if (url.pathname === "/api/v1/admin/identities/review")
    return reviewExternalIdentity(request, env);
  if (url.pathname === "/api/v1/admin/identities/igdb")
    return recordIgdbIdentity(request, env);
  if (url.pathname === "/api/v1/admin/identities/gog")
    return recordGogIdentity(request, env);
  if (isGameIdentitiesRoute(url.pathname)) return gameIdentities(request, env);
  if (isMetadataRoute(url.pathname)) return metadataRequest(request, env);
  if (url.pathname === "/api/v1/admin/identities/resolve")
    return resolveIdentities(request, env);
  if (url.pathname === "/api/v1/admin/games")
    return administrativeGames(request, env);
  if (isSubmissionRoute(url.pathname)) return submissionRequest(request, env);
  if (isDeliveryRoute(url.pathname)) return deliveryRequest(request, env);
  if (isVersionRoute(url.pathname)) return versionRequest(request, env);
  if (isSteamConfirmRoute(url.pathname))
    return steamConfirmRequest(request, env);
  if (isSteamPreviewRoute(url.pathname))
    return steamPreviewRequest(request, env);
  if (isXboxConfirmRoute(url.pathname)) return xboxConfirmRequest(request, env);
  if (isXboxPreviewRoute(url.pathname)) return xboxPreviewRequest(request, env);
  if (isEpicConfirmRoute(url.pathname)) return epicConfirmRequest(request, env);
  if (isEpicPreviewRoute(url.pathname)) return epicPreviewRequest(request, env);
  if (isEAConfirmRoute(url.pathname)) return eaConfirmRequest(request, env);
  if (isEAPreviewRoute(url.pathname)) return eaPreviewRequest(request, env);
  if (isUbisoftConfirmRoute(url.pathname))
    return ubisoftConfirmRequest(request, env);
  if (isUbisoftPreviewRoute(url.pathname))
    return ubisoftPreviewRequest(request, env);
  if (isPlayStationConfirmRoute(url.pathname))
    return playStationConfirmRequest(request, env);
  if (isPlayStationPreviewRoute(url.pathname))
    return playStationPreviewRequest(request, env);
  if (accountPaths.includes(url.pathname)) return accountRequest(request, env);
  if (request.method !== "GET")
    return reply({ error: "Method not allowed." }, 405);
  if (url.pathname === "/api/v1/health")
    return reply({
      service: "KnownGDB API",
      status: "ok",
      catalogConfigured: Boolean(env.SUPABASE_URL && env.SUPABASE_SECRET_KEY),
    });
  if (url.pathname === "/api/v1/asset-roles")
    return reply({ roles: assetRoles });
  if (!["/api/v1/games", "/api/v1/admin/session"].includes(url.pathname))
    return reply({ error: "Not found." }, 404);
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY)
    return reply({ error: "Catalog connection is not configured." }, 503);
  try {
    const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    if (url.pathname === "/api/v1/admin/session") {
      const token = request.headers
        .get("authorization")
        ?.match(/^Bearer (\S+)$/)?.[1];
      if (!token) return reply({ error: "Authentication required." }, 401);
      const {
        data: { user },
        error,
      } = await client.auth.getUser(token);
      if (
        error &&
        (!error.status || error.status >= 500 || error.status === 429)
      )
        return reply(
          { error: "Identity verification is temporarily unavailable." },
          503,
        );
      if (error || !user)
        return reply({ error: "Authentication required." }, 401);
      const membership = await client
        .schema("catalog")
        .from("admin_members")
        .select("role")
        .eq("user_id", user.id)
        .eq("active", true)
        .maybeSingle();
      if (membership.error)
        return reply(
          { error: "Administrative authorization is unavailable." },
          503,
        );
      if (!membership.data)
        return reply({ error: "Administrative permission required." }, 403);
      const role = membership.data.role;
      if (!["super_admin", "moderator"].includes(role))
        return reply({ error: "Administrative permission required." }, 403);
      return reply({ role, publicationIdentities: creditOptions(role, true) });
    }
    const query = (url.searchParams.get("q") ?? "").trim();
    if (query.length > 120)
      return reply({ error: "Search is limited to 120 characters." }, 400);
    let lookup = client
      .schema("catalog")
      .from("game_localizations")
      .select("game_id,title,language,games!inner(status,item_type)")
      .eq("moderation_status", "approved")
      .eq("games.status", "published")
      .order("title")
      .limit(50);
    if (query)
      lookup = lookup.ilike("title", `%${query.replace(/[\\%_]/g, "\\$&")}%`);
    const { data, error } = await lookup;
    if (error)
      return reply({ error: "Catalog is temporarily unavailable." }, 503);
    const games: GameSummary[] = (data ?? []).map((row) => {
      const relation = row.games as unknown as
        | { item_type: GameSummary["itemType"] }
        | Array<{ item_type: GameSummary["itemType"] }>;
      return {
        id: row.game_id,
        title: row.title,
        language: row.language,
        itemType:
          (Array.isArray(relation) ? relation[0] : relation)?.item_type ??
          "game",
      };
    });
    return reply({ games });
  } catch {
    return reply({ error: "Service is temporarily unavailable." }, 503);
  }
}
