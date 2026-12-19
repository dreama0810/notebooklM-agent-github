#!/usr/bin/env node
// MCP server (stdio) exposing a Volvo car through the Volvo Cars API.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createTokenProvider, getConfig } from "./auth.js";
import { VolvoClient } from "./volvo.js";

const config = getConfig();
const client = new VolvoClient({
  apiKey: config.apiKey,
  getAccessToken: createTokenProvider(config),
  baseUrl: process.env.VOLVO_API_BASE_URL,
  defaultVin: process.env.VOLVO_VIN,
});
// Remote commands act on a real car, so they stay off unless explicitly enabled.
const commandsEnabled = /^(1|true|yes)$/i.test(process.env.VOLVO_ENABLE_COMMANDS || "");

const server = new McpServer({ name: "volvo-mcp", version: "0.1.0" });

const vin = z
  .string()
  .optional()
  .describe("Vehicle VIN. Optional when VOLVO_VIN is set or the account has a single vehicle.");

const readOnly = { readOnlyHint: true, openWorldHint: true };

function tool(name, description, inputSchema, annotations, handler) {
  server.registerTool(name, { description, inputSchema, annotations }, async (args) => {
    try {
      const result = await handler(args);
      return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: e.message }] };
    }
  });
}

tool("list_vehicles", "List the VINs of the vehicles linked to the signed-in Volvo ID.", {}, readOnly, () =>
  client.listVehicles()
);

tool(
  "get_vehicle_details",
  "Model, model year, colour, battery capacity and other static details of the vehicle.",
  { vin },
  readOnly,
  (a) => client.vehicleDetails(a.vin)
);

tool(
  "get_energy_state",
  "Battery charge level (%), electric range, charging status, charger connection, " +
    "estimated time to target charge, target charge level and charging power.",
  { vin },
  readOnly,
  (a) => client.energyState(a.vin)
);

tool(
  "get_energy_capabilities",
  "Which energy data points this vehicle supports. Use when get_energy_state returns unsupported fields.",
  { vin },
  readOnly,
  (a) => client.energyCapabilities(a.vin)
);

const STATUS_CATEGORIES = {
  doors: "door, hood, tailgate open state and central lock state",
  windows: "window and sunroof open state",
  odometer: "total distance driven",
  statistics: "trip statistics: average consumption, average speed, trip meters, range",
  tyres: "tyre pressure warnings per wheel",
  warnings: "exterior light bulb failure warnings",
  diagnostics: "service warnings, distance and time to next service, washer fluid",
  brakes: "brake fluid level warning",
  "engine-status": "whether the vehicle is running",
  engine: "engine / coolant / oil warnings (mostly for combustion models)",
  fuel: "fuel amount and battery charge level (legacy endpoint; prefer get_energy_state for EVs)",
  "command-accessibility": "whether the car is reachable for remote commands",
  commands: "list of remote commands this vehicle supports",
};

tool(
  "get_vehicle_status",
  "Read one category of vehicle status. Categories:\n" +
    Object.entries(STATUS_CATEGORIES)
      .map(([k, v]) => `- ${k}: ${v}`)
      .join("\n"),
  { category: z.enum(Object.keys(STATUS_CATEGORIES)), vin },
  readOnly,
  (a) => client.status(a.category, a.vin)
);

tool(
  "get_location",
  "Last known GPS position and heading of the vehicle. Requires the restricted location:read scope.",
  { vin },
  readOnly,
  (a) => client.location(a.vin)
);

if (commandsEnabled) {
  tool(
    "send_command",
    "Send a remote command to the real vehicle. Only call this when the user explicitly asked for it. " +
      "Commands: lock, lock-reduced-guard, unlock (the car relocks if no door is opened), " +
      "climatization-start, climatization-stop, honk, flash, honk-flash. " +
      "Returns invokeStatus (e.g. COMPLETED, WAITING, REJECTED, TIMEOUT).",
    {
      command: z.enum([
        "lock",
        "lock-reduced-guard",
        "unlock",
        "climatization-start",
        "climatization-stop",
        "honk",
        "flash",
        "honk-flash",
      ]),
      vin,
    },
    { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    (a) => client.command(a.command, a.vin)
  );
}

await server.connect(new StdioServerTransport());
