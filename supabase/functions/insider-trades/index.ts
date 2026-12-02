// Fetches the last 30 days of NewsWeb managers' transactions and their full
// message bodies. The frontend parses only explicitly disclosed trade details.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const NEWS_URL = "https://api3.oslo.oslobors.no/v1/newsreader";
const CATEGORY_ID = 1102;
const WINDOW_DAYS = 30;
const CACHE_TTL_SECONDS = 15 * 60;
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-internal-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0 Safari/537.36 TollbugataProfits/2.0";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!supabaseUrl || !serviceRoleKey) {
  throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
}
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

async function fetchObject(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20_000),
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
  });
  if (!response.ok) {
    throw new Error(`NewsWeb svarte HTTP ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("NewsWeb returnerte ugyldig JSON.");
  }
  return payload as Record<string, unknown>;
}

async function authorize(request: Request): Promise<Response | null> {
  const internalSecret = Deno.env.get("SIMULATOR_SECRET") ?? "";
  const providedSecret = request.headers.get("x-internal-secret") ?? "";
  if (internalSecret.length > 0 && safeEqual(providedSecret, internalSecret)) {
    return null;
  }
  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Missing bearer token" }, 401);
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return json({ error: "Invalid session" }, 401);
  const allowedEmails = [
    Deno.env.get("ALLOWED_EMAILS") ?? "",
    Deno.env.get("OWNER_EMAIL") ?? "",
  ]
    .join(",")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  const userEmail = data.user.email?.trim().toLowerCase();
  if (
    allowedEmails.length > 0 &&
    (!userEmail || !allowedEmails.includes(userEmail))
  ) {
    return json({ error: "This account is not allowed" }, 403);
  }
  return null;
}

function dateWindow(now: Date) {
  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - WINDOW_DAYS);
  return {
    fromDate: from.toISOString().slice(0, 10),
    toDate: now.toISOString().slice(0, 10),
  };
}

async function loadTrades() {
  const now = new Date();
  const { fromDate, toDate } = dateWindow(now);
  const cacheKey = `insider-trades-v1-${fromDate}`;
  const { data: cache } = await admin
    .from("market_cache")
    .select("payload,fetched_at,expires_at")
    .eq("key", cacheKey)
    .maybeSingle();

  if (cache && new Date(cache.expires_at).getTime() > now.getTime()) {
    const saved = cache.payload as Record<string, unknown>;
    return { ...saved, fetchedAt: cache.fetched_at, source: "cache" };
  }

  try {
    const query = new URLSearchParams({
      category: String(CATEGORY_ID),
      fromDate,
      toDate,
    });
    const listed = await fetchObject(`${NEWS_URL}/list?${query.toString()}`);
    const listedData = listed.data as Record<string, unknown> | undefined;
    const messages = Array.isArray(listedData?.messages)
      ? listedData.messages.filter((row): row is Record<string, unknown> =>
        !!row && typeof row === "object" && !Array.isArray(row)
      )
      : null;
    if (!messages) throw new Error("NewsWeb-svaret mangler meldingslisten.");

    const activeMessages = messages
      .filter((message) => Number(message.correctedByMessageId ?? 0) === 0)
      .sort((a, b) =>
        String(b.publishedTime ?? "").localeCompare(
          String(a.publishedTime ?? ""),
        )
      );
    const detailed: Array<Record<string, unknown>> = [];
    let next = 0;
    const workers = Array.from(
      { length: Math.min(8, activeMessages.length) },
      async () => {
        while (next < activeMessages.length) {
          const index = next++;
          const summary = activeMessages[index];
          const messageId = Number(summary.messageId ?? summary.id);
          if (!Number.isFinite(messageId)) continue;
          try {
            const detail = await fetchObject(
              `${NEWS_URL}/message?messageId=${encodeURIComponent(messageId)}`,
            );
            const detailData = detail.data as Record<string, unknown> | undefined;
            const message = detailData?.message as
              | Record<string, unknown>
              | undefined;
            detailed[index] = {
              messageId,
              ticker: String(summary.issuerSign ?? "").trim().toUpperCase(),
              company: String(summary.issuerName ?? "").trim(),
              title: String(summary.title ?? "").trim(),
              publishedAt: String(summary.publishedTime ?? ""),
              markets: Array.isArray(summary.markets) ? summary.markets : [],
              body: typeof message?.body === "string" ? message.body : "",
              url: `https://newsweb.oslobors.no/message/${messageId}`,
              detailAvailable: !!message,
            };
          } catch (error) {
            // Keep the headline if an individual message detail is unavailable.
            detailed[index] = {
              messageId,
              ticker: String(summary.issuerSign ?? "").trim().toUpperCase(),
              company: String(summary.issuerName ?? "").trim(),
              title: String(summary.title ?? "").trim(),
              publishedAt: String(summary.publishedTime ?? ""),
              markets: Array.isArray(summary.markets) ? summary.markets : [],
              body: "",
              url: `https://newsweb.oslobors.no/message/${messageId}`,
              detailAvailable: false,
              detailError: errorMessage(error),
            };
          }
        }
      },
    );
    await Promise.all(workers);
    const items = detailed.filter(Boolean);
    const unavailableDetails = items.filter((item) => !item.detailAvailable).length;
    const payload = {
      items,
      fromDate,
      toDate,
      fetchedAt: now.toISOString(),
      source: "live",
      warning: unavailableDetails > 0
        ? `Meldingstekst mangler for ${unavailableDetails} av ${items.length} børsmeldinger.`
        : null,
    };
    const expiresAt = new Date(now.getTime() + CACHE_TTL_SECONDS * 1000);
    await admin.from("market_cache").upsert(
      {
        key: cacheKey,
        payload,
        fetched_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
        source: "live",
      },
      { onConflict: "key" },
    );
    return payload;
  } catch (error) {
    if (cache?.payload) {
      return {
        ...(cache.payload as Record<string, unknown>),
        fetchedAt: cache.fetched_at,
        source: "stale-cache",
        warning: `NewsWeb kunne ikke oppdateres (${errorMessage(error)}). Viser sist lagrede data.`,
      };
    }
    throw error;
  }
}

serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }
  try {
    const authorizationError = await authorize(request);
    if (authorizationError) return authorizationError;
    return json(await loadTrades());
  } catch (error) {
    console.error("insider-trades failed", error);
    return json({ error: errorMessage(error) }, 502);
  }
});
