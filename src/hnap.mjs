import { createHmac } from "node:crypto";

export const ACTION_BASE_URL = "http://purenetworks.com/HNAP1/";

export function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function unescapeXml(value) {
  return String(value)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

export function xmlElement(name, value) {
  if (value && typeof value === "object" && "rawXml" in value) {
    return `<${name}>${value.rawXml}</${name}>`;
  }
  return `<${name}>${escapeXml(value ?? "")}</${name}>`;
}

export function soapEnvelope(method, parameters = {}) {
  const body = Object.entries(parameters)
    .map(([name, value]) => xmlElement(name, value))
    .join("");
  return `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" ` +
    `xmlns:xsd="http://www.w3.org/2001/XMLSchema" ` +
    `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<soap:Body><${method} xmlns="${ACTION_BASE_URL}">${body}</${method}></soap:Body>` +
    `</soap:Envelope>`;
}

function tagPattern(name, global = false) {
  return new RegExp(
    `<(?:[A-Za-z_][\\w.-]*:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z_][\\w.-]*:)?${name}>`,
    global ? "gi" : "i",
  );
}

export function xmlValue(xml, name, { required = true } = {}) {
  const match = tagPattern(name).exec(xml);
  if (!match) {
    if (required) throw new Error(`HNAP response did not contain <${name}>`);
    return undefined;
  }
  return unescapeXml(match[1].replace(/<[^>]*>/g, "").trim());
}

export function xmlValues(xml, name) {
  return [...xml.matchAll(tagPattern(name, true))].map((match) =>
    unescapeXml(match[1].replace(/<[^>]*>/g, "").trim()),
  );
}

export function xmlBlocks(xml, name) {
  return [...xml.matchAll(tagPattern(name, true))].map((match) => match[1]);
}

export function hmacMd5(key, message) {
  return createHmac("md5", key).update(message, "utf8").digest("hex").toUpperCase();
}

// The S160's AES.js passes the unexpanded key to AES_Encrypt. With a
// 32-byte key array this performs only the initial and final rounds.
export function encryptWifiPassword(password, privateKeyHex) {
  const table = Buffer.from(
    "637c777bf26b6fc53001672bfed7ab76ca82c97dfa5947f0add4a2af9ca472c0" +
    "b7fd9326363ff7cc34a5e5f171d8311504c723c31896059a071280e2eb27b275" +
    "09832c1a1b6e5aa0523bd6b329e32f8453d100ed20fcb15b6acbbe394a4c58cf" +
    "d0efaafb434d338545f9027f503c9fa851a3408f929d38f5bcb6da2110fff3d2" +
    "cd0c13ec5f974417c4a77e3d645d197360814fdc222a908846eeb814de5e0bdb" +
    "e0323a0a4906245cc2d3ac629195e479e7c8376d8dd54ea96c56f4ea657aae08" +
    "ba78252e1ca6b4c6e8dd741f4bbd8b8a703eb5664803f60e613557b986c11d9e" +
    "e1f8981169d98e949b1e87e9ce5528df8ca1890dbfe6426841992d0fb054bb16", "hex");
  const key = Buffer.alloc(32);
  Buffer.from(privateKeyHex.slice(0, 32), "hex").copy(key);
  const hex = String(password).split("").map(c => c.charCodeAt(0).toString(16)).join("");
  if (hex.length > 128) throw new Error("Wi-Fi password exceeds the device limit");
  const plain = Buffer.alloc(64);
  for (let i = 0; i < hex.length; i += 2) plain[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  const shift = [0, 5, 10, 15, 4, 9, 14, 3, 8, 13, 2, 7, 12, 1, 6, 11];
  const output = Buffer.alloc(64);
  for (let offset = 0; offset < 64; offset += 16) {
    const sub = Array.from({length: 16}, (_, i) => table[plain[offset + i] ^ key[i]]);
    for (let i = 0; i < 16; i++) output[offset + i] = sub[shift[i]] ^ key[16 + i];
  }
  return output.toString("hex");
}

export class HnapClient {
  constructor({ host, pin, timeoutMs = 10_000, fetchImpl = globalThis.fetch }) {
    this.host = host.replace(/^https?:\/\//, "").replace(/\/$/, "");
    this.pin = String(pin ?? "");
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
    this.cookie = undefined;
    this.privateKey = undefined;
  }

  get url() {
    return `http://${this.host}/HNAP1/`;
  }

  async request(method, parameters = {}, { authenticate = true } = {}) {
    if (authenticate && !this.privateKey) await this.login();

    const headers = {
      "Content-Type": "text/xml; charset=utf-8",
      SOAPAction: `"${ACTION_BASE_URL}${method}"`,
    };

    if (this.cookie) headers.Cookie = `uid=${this.cookie}`;
    if (authenticate && this.privateKey) {
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = hmacMd5(
        this.privateKey,
        `${timestamp}"${ACTION_BASE_URL}${method}"`,
      );
      headers.HNAP_AUTH = `${signature} ${timestamp}`;
    }

    const response = await this.fetch(this.url, {
      method: "POST",
      headers,
      body: soapEnvelope(method, parameters),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const xml = await response.text();
    if (!response.ok) {
      throw new Error(`HNAP ${method} failed with HTTP ${response.status}: ${xml.slice(0, 200)}`);
    }
    if (!xml.includes(`${method}Response`)) {
      throw new Error(`Unexpected HNAP ${method} response: ${xml.slice(0, 300)}`);
    }
    return xml;
  }

  async login() {
    if (!/^\d{6}$/.test(this.pin)) {
      throw new Error("The device PIN must be the six digits printed on its label");
    }

    const challengeResponse = await this.request(
      "Login",
      { Action: "request", Username: "Admin", LoginPassword: "", Captcha: "" },
      { authenticate: false },
    );
    const challenge = xmlValue(challengeResponse, "Challenge");
    const publicKey = xmlValue(challengeResponse, "PublicKey");
    this.cookie = xmlValue(challengeResponse, "Cookie");
    this.privateKey = hmacMd5(`${publicKey}${this.pin}`, challenge);

    const password = hmacMd5(this.privateKey, challenge);
    const loginResponse = await this.request("Login", {
      Action: "login",
      Username: "Admin",
      LoginPassword: password,
      Captcha: "",
    });
    const result = xmlValue(loginResponse, "LoginResult");
    if (result.toLowerCase() !== "success") {
      this.privateKey = undefined;
      throw new Error(`Device rejected the PIN (${result})`);
    }
  }

  async deviceInfo() {
    const xml = await this.request("GetDeviceSettings");
    const optional = (name) => xmlValue(xml, name, { required: false });
    return {
      model: optional("ModelName"),
      name: optional("DeviceName"),
      mac: optional("DeviceMacId"),
      firmware: optional("FirmwareVersion"),
      hardware: optional("HardwareVersion"),
      actions: xmlValues(xml, "string").map((value) => value.split("/").at(-1)),
      rawXml: xml,
    };
  }

  async waterDetected(moduleId = 1) {
    const xml = await this.request("GetWaterDetectorState", { ModuleID: moduleId });
    const result = xmlValue(xml, "GetWaterDetectorStateResult", { required: false });
    if (result && result !== "OK") throw new Error(`GetWaterDetectorState returned ${result}`);
    return xmlValue(xml, "IsWater").toLowerCase() === "true";
  }

  async startWifiSurvey() {
    return this.request("SetTriggerWirelessSiteSurvey", { RadioID: "RADIO_2.4GHz" });
  }

  async wifiSurvey() {
    const xml = await this.request("GetSiteSurvey", { RadioID: "RADIO_2.4GHz" });
    const candidateBlockNames = ["APStatInfo", "SiteSurveyInfo", "SurveyInfo", "SiteSurvey"];
    let blocks = [];
    for (const name of candidateBlockNames) {
      blocks = xmlBlocks(xml, name);
      if (blocks.length) break;
    }

    const read = (block, ...names) => {
      for (const name of names) {
        const value = xmlValue(block, name, { required: false });
        if (value !== undefined) return value;
      }
      return undefined;
    };
    return {
      networks: blocks.map((block) => ({
        ssid: read(block, "SSID", "Ssid"),
        bssid: read(block, "MacAddress", "BSSID", "Bssid"),
        signal: read(block, "SignalStrength", "Signal", "RSSI"),
        security: read(block, "SecurityType", "Type"),
        encryption: read(block, "Encryption", "string"),
      })),
      rawXml: xml,
    };
  }

  async provisionWifi({ ssid, bssid, password }) {
    if (!this.privateKey) await this.login();
    const isOpen = password === "";
    const security = isOpen
      ? "<SecurityInfo><SecurityType>NONE</SecurityType><Encryptions><string>NONE</string></Encryptions></SecurityInfo>"
      : "<SecurityInfo><SecurityType>WPA2-PSK</SecurityType><Encryptions><string>AES</string></Encryptions></SecurityInfo>";
    const key = isOpen ? "x" : encryptWifiPassword(password, this.privateKey);

    return this.request("SetAPClientSettings", {
      RadioID: "RADIO_2.4GHz",
      Enabled: "true",
      SSID: ssid,
      MacAddress: bssid,
      ChannelWidth: 1,
      SupportedSecurity: { rawXml: security },
      Key: key,
    });
  }
}
