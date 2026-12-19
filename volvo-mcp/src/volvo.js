// Thin client for the Volvo Cars API (https://developer.volvocars.com/apis/).

const CONNECTED = "/connected-vehicle/v2/vehicles";
const ENERGY = "/energy/v2/vehicles";
const LOCATION = "/location/v1/vehicles";

export class VolvoApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "VolvoApiError";
    this.status = status;
  }
}

export class VolvoClient {
  constructor({ apiKey, getAccessToken, baseUrl, defaultVin }) {
    this.apiKey = apiKey;
    this.getAccessToken = getAccessToken;
    this.baseUrl = (baseUrl || "https://api.volvocars.com").replace(/\/$/, "");
    this.defaultVin = defaultVin || "";
  }

  async request(method, path, body) {
    if (!this.apiKey) {
      throw new VolvoApiError("VOLVO_API_KEY is not set (the VCC API key from the developer portal).");
    }
    const headers = {
      Authorization: `Bearer ${await this.getAccessToken()}`,
      "vcc-api-key": this.apiKey,
      Accept: "application/json",
    };
    if (method === "POST") headers["Content-Type"] = "application/json";

    const res = await fetch(this.baseUrl + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = data.error || {};
      const detail = [err.message, err.description].filter(Boolean).join(" ") || res.statusText;
      let hint = "";
      if (res.status === 401) hint = " (access token expired or invalid)";
      if (res.status === 403) hint = " (the token lacks the scope for this endpoint, or the API key is wrong)";
      if (res.status === 404) hint = " (not available for this vehicle)";
      throw new VolvoApiError(`Volvo API ${res.status}: ${detail}${hint}`, res.status);
    }
    return data;
  }

  /** Uses the given VIN, the configured default, or the only vehicle on the account. */
  async resolveVin(vin) {
    if (vin) return vin;
    if (this.defaultVin) return this.defaultVin;
    const vins = await this.listVehicles();
    if (vins.length === 1) {
      this.defaultVin = vins[0];
      return vins[0];
    }
    if (vins.length === 0) throw new VolvoApiError("No vehicles are linked to this Volvo ID.");
    throw new VolvoApiError(`Several vehicles found; pass a vin. Options: ${vins.join(", ")}`);
  }

  async listVehicles() {
    const body = await this.request("GET", CONNECTED);
    return (body.data || []).map((v) => v.vin);
  }

  async vehicleDetails(vin) {
    return (await this.request("GET", `${CONNECTED}/${await this.resolveVin(vin)}`)).data;
  }

  async status(category, vin) {
    return (await this.request("GET", `${CONNECTED}/${await this.resolveVin(vin)}/${category}`)).data;
  }

  async energyState(vin) {
    return this.request("GET", `${ENERGY}/${await this.resolveVin(vin)}/state`);
  }

  async energyCapabilities(vin) {
    return this.request("GET", `${ENERGY}/${await this.resolveVin(vin)}/capabilities`);
  }

  async location(vin) {
    return (await this.request("GET", `${LOCATION}/${await this.resolveVin(vin)}/location`)).data;
  }

  async command(command, vin) {
    const path = `${CONNECTED}/${await this.resolveVin(vin)}/commands/${command}`;
    try {
      return (await this.request("POST", path)).data;
    } catch (e) {
      // The API has been seen rejecting body-less POSTs with 415 while accepting `{}`.
      if (e.status !== 415) throw e;
      return (await this.request("POST", path, {})).data;
    }
  }
}
