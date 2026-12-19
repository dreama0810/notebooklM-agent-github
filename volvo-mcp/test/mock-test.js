// Runs the MCP server against a local fake Volvo API and checks the tools end to end.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const VIN = "YV1TESTVIN0000001";
const seen = [];
const api = createServer((req, res) => {
  seen.push({ method: req.method, url: req.url, key: req.headers["vcc-api-key"], auth: req.headers.authorization });
  const send = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.headers.authorization !== "Bearer test-token") return send(401, { error: { message: "Unauthorized" } });
  const routes = {
    "GET /connected-vehicle/v2/vehicles": { data: [{ vin: VIN }] },
    [`GET /connected-vehicle/v2/vehicles/${VIN}`]: { data: { vin: VIN, descriptions: { model: "EX90" } } },
    [`GET /connected-vehicle/v2/vehicles/${VIN}/doors`]: { data: { centralLock: { value: "LOCKED" } } },
    [`GET /energy/v2/vehicles/${VIN}/state`]: { batteryChargeLevel: { status: "OK", value: 72, unit: "percentage" } },
    [`GET /location/v1/vehicles/${VIN}/location`]: { data: { geometry: { coordinates: [11.97, 57.7] } } },
    [`POST /connected-vehicle/v2/vehicles/${VIN}/commands/lock`]: { data: { vin: VIN, invokeStatus: "COMPLETED" } },
  };
  const hit = routes[`${req.method} ${req.url}`];
  return hit ? send(200, hit) : send(404, { error: { message: "NOT_FOUND" } });
});
await new Promise((r) => api.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${api.address().port}`;

async function connect(extraEnv) {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["src/server.js"],
      env: { PATH: process.env.PATH, VOLVO_API_KEY: "key", VOLVO_ACCESS_TOKEN: "test-token", VOLVO_API_BASE_URL: baseUrl, ...extraEnv },
    })
  );
  return client;
}
const call = async (c, name, args = {}) => {
  const r = await c.callTool({ name, arguments: args });
  return { isError: !!r.isError, text: r.content[0].text };
};

// Commands are hidden by default.
let c = await connect({});
let names = (await c.listTools()).tools.map((t) => t.name);
assert.ok(!names.includes("send_command"), "send_command must be off by default");
assert.deepEqual(JSON.parse((await call(c, "list_vehicles")).text), [VIN]);
assert.equal(JSON.parse((await call(c, "get_energy_state")).text).batteryChargeLevel.value, 72); // VIN auto-resolved
assert.equal(JSON.parse((await call(c, "get_vehicle_details")).text).descriptions.model, "EX90");
assert.equal(JSON.parse((await call(c, "get_vehicle_status", { category: "doors" })).text).centralLock.value, "LOCKED");
assert.ok(JSON.parse((await call(c, "get_location")).text).geometry);
const missing = await call(c, "get_vehicle_status", { category: "tyres" });
assert.ok(missing.isError && missing.text.includes("404"), "API errors surface as tool errors");
assert.ok(seen.every((r) => r.key === "key"), "vcc-api-key header sent");
await c.close();

// Commands appear when enabled.
c = await connect({ VOLVO_ENABLE_COMMANDS: "1" });
names = (await c.listTools()).tools.map((t) => t.name);
assert.ok(names.includes("send_command"));
assert.equal(JSON.parse((await call(c, "send_command", { command: "lock" })).text).invokeStatus, "COMPLETED");
await c.close();

// A bad token is reported, not thrown.
c = await connect({ VOLVO_ACCESS_TOKEN: "wrong" });
const bad = await call(c, "list_vehicles");
assert.ok(bad.isError && bad.text.includes("401"));
await c.close();

api.close();
console.log(`OK - tools: ${names.join(", ")}`);
