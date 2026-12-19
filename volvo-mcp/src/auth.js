// Volvo ID (OAuth2 + PKCE) token handling.
//
// Two ways to authenticate:
//  1. VOLVO_ACCESS_TOKEN  - a short-lived test token copied from the developer portal.
//  2. VOLVO_CLIENT_ID / VOLVO_CLIENT_SECRET - a published application. Run `npm run login`
//     once; the refresh token is stored on disk and access tokens are renewed automatically.

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const NEW_SERVER = {
  authorizeUrl: "https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/auth",
  tokenUrl: "https://auth.volvocars.com/realms/volvocars/protocol/openid-connect/token",
};
// Applications created before the Volvo ID migration have client IDs starting with "dc-".
const LEGACY_SERVER = {
  authorizeUrl: "https://volvoid.eu.volvocars.com/as/authorization.oauth2",
  tokenUrl: "https://volvoid.eu.volvocars.com/as/token.oauth2",
};

const READ_SCOPES = [
  "openid",
  "conve:battery_charge_level",
  "conve:brake_status",
  "conve:climatization_start_stop",
  "conve:command_accessibility",
  "conve:commands",
  "conve:diagnostics_engine_status",
  "conve:diagnostics_workshop",
  "conve:doors_status",
  "conve:engine_status",
  "conve:fuel_status",
  "conve:lock_status",
  "conve:odometer_status",
  "conve:trip_statistics",
  "conve:tyre_status",
  "conve:vehicle_relation",
  "conve:warnings",
  "conve:windows_status",
  "energy:capability:read",
  "energy:state:read",
];
// These need extra approval from Volvo when the application is published.
const RESTRICTED_SCOPES = ["conve:lock", "conve:unlock", "conve:honk_flash", "location:read"];

export function getConfig(env = process.env) {
  const clientId = env.VOLVO_CLIENT_ID || "";
  const server = clientId.startsWith("dc-") ? LEGACY_SERVER : NEW_SERVER;
  return {
    apiKey: env.VOLVO_API_KEY || "",
    staticToken: env.VOLVO_ACCESS_TOKEN || "",
    clientId,
    clientSecret: env.VOLVO_CLIENT_SECRET || "",
    redirectUri: env.VOLVO_REDIRECT_URI || "http://localhost:8765/callback",
    scopes: env.VOLVO_SCOPES
      ? env.VOLVO_SCOPES.split(/[\s,]+/).filter(Boolean)
      : [...READ_SCOPES, ...RESTRICTED_SCOPES],
    authorizeUrl: env.VOLVO_AUTHORIZE_URL || server.authorizeUrl,
    tokenUrl: env.VOLVO_TOKEN_URL || server.tokenUrl,
    tokenFile: env.VOLVO_TOKEN_FILE || join(homedir(), ".volvo-mcp", "tokens.json"),
  };
}

export function createPkce() {
  const verifier = randomBytes(64).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildAuthorizeUrl(config, { challenge, state }) {
  const url = new URL(config.authorizeUrl);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scopes.join(" "),
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  }).toString();
  return url.toString();
}

async function tokenRequest(config, params) {
  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  const res = await fetch(config.tokenUrl, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = body.error_description || body.error || res.statusText;
    throw new Error(`Volvo ID token request failed (${res.status}): ${detail}`);
  }
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token ?? params.refresh_token,
    expires_at: Date.now() + Number(body.expires_in ?? 0) * 1000,
  };
}

export async function exchangeCode(config, code, verifier) {
  return tokenRequest(config, {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    code_verifier: verifier,
  });
}

export async function saveTokens(config, tokens) {
  await mkdir(dirname(config.tokenFile), { recursive: true });
  await writeFile(config.tokenFile, JSON.stringify(tokens, null, 2), { mode: 0o600 });
  await chmod(config.tokenFile, 0o600);
}

async function loadTokens(config) {
  try {
    return JSON.parse(await readFile(config.tokenFile, "utf8"));
  } catch {
    return null;
  }
}

/** Returns a function that resolves to a valid access token, refreshing when needed. */
export function createTokenProvider(config) {
  let tokens = null;
  let refreshing = null;

  return async function getAccessToken() {
    if (config.staticToken) return config.staticToken;

    tokens ??= await loadTokens(config);
    if (!tokens?.refresh_token) {
      throw new Error(
        "Not signed in to Volvo. Set VOLVO_ACCESS_TOKEN (test token from the developer portal), " +
          "or set VOLVO_CLIENT_ID / VOLVO_CLIENT_SECRET and run `npm run login` once."
      );
    }
    if (tokens.access_token && tokens.expires_at > Date.now() + 30_000) {
      return tokens.access_token;
    }
    if (!config.clientId || !config.clientSecret) {
      throw new Error("VOLVO_CLIENT_ID and VOLVO_CLIENT_SECRET are required to refresh the token.");
    }
    refreshing ??= tokenRequest(config, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    })
      .then(async (fresh) => {
        tokens = fresh;
        await saveTokens(config, fresh);
      })
      .finally(() => {
        refreshing = null;
      });
    await refreshing;
    return tokens.access_token;
  };
}
