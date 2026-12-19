#!/usr/bin/env node
// One-time Volvo ID sign-in. Stores the refresh token so the MCP server can renew access tokens.
//
//   VOLVO_CLIENT_ID=... VOLVO_CLIENT_SECRET=... npm run login

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";
import { buildAuthorizeUrl, createPkce, exchangeCode, getConfig, saveTokens } from "./auth.js";

const config = getConfig();
if (!config.clientId || !config.clientSecret) {
  console.error("Set VOLVO_CLIENT_ID and VOLVO_CLIENT_SECRET first.");
  process.exit(1);
}

const { verifier, challenge } = createPkce();
const state = randomBytes(16).toString("hex");
const redirect = new URL(config.redirectUri);
const isLocal = ["localhost", "127.0.0.1"].includes(redirect.hostname) && redirect.protocol === "http:";

console.log("\n1. Open this URL in a browser and sign in with your Volvo ID:\n");
console.log(buildAuthorizeUrl(config, { challenge, state }));

function readCallback(url) {
  if (url.searchParams.get("error")) {
    throw new Error(`${url.searchParams.get("error")}: ${url.searchParams.get("error_description") || ""}`);
  }
  if (url.searchParams.get("state") !== state) throw new Error("State mismatch; start again.");
  const code = url.searchParams.get("code");
  if (!code) throw new Error("No authorization code in the redirect.");
  return code;
}

async function waitForLocalRedirect() {
  console.log(`\n2. Waiting for the redirect on ${config.redirectUri} ...`);
  return new Promise((resolve, reject) => {
    const httpServer = createServer((req, res) => {
      const url = new URL(req.url, config.redirectUri);
      if (url.pathname !== redirect.pathname) {
        res.writeHead(404).end();
        return;
      }
      try {
        const code = readCallback(url);
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Signed in. You can close this tab.");
        resolve(code);
      } catch (e) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Sign-in failed: ${e.message}`);
        reject(e);
      } finally {
        httpServer.close();
      }
    });
    httpServer.on("error", reject);
    httpServer.listen(Number(redirect.port) || 80, "127.0.0.1");
  });
}

async function askForRedirectUrl() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const pasted = await rl.question("\n2. After signing in, paste the full URL you were redirected to:\n> ");
  rl.close();
  return readCallback(new URL(pasted.trim()));
}

try {
  const code = isLocal ? await waitForLocalRedirect() : await askForRedirectUrl();
  await saveTokens(config, await exchangeCode(config, code, verifier));
  console.log(`\nDone. Tokens saved to ${config.tokenFile}`);
} catch (e) {
  console.error(`\nLogin failed: ${e.message}`);
  process.exit(1);
}
