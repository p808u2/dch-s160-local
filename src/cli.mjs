#!/usr/bin/env node

import process from "node:process";
import { HnapClient, xmlValue } from "./hnap.mjs";

function usage(exitCode = 0) {
  console.log(`Cloud-free D-Link DCH-S160 utility

Usage:
  node src/cli.mjs probe --host IP
  node src/cli.mjs info --pin 123456 --host IP
  node src/cli.mjs survey --pin 123456 --host IP
  node src/cli.mjs provision --pin 123456 --ssid NAME [--bssid MAC] --host IP --apply
  node src/cli.mjs state --pin 123456 --host IP
  node src/cli.mjs monitor --pin 123456 --host IP [--interval 5]

Notes:
  * Join the sensor's setup network and determine its local IP first.
  * provision prompts for the Wi-Fi password without echoing it.
  * The target network must provide 2.4 GHz WPA2/AES compatibility.
  * provision is read-only unless --apply is present.`);
  process.exit(exitCode);
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    if (key === "apply" || key === "raw") {
      options[key] = true;
      continue;
    }
    const value = rest[++index];
    if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for --${key}`);
    options[key] = value;
  }
  return { command, options };
}

async function readSecret(prompt) {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8").replace(/[\r\n]+$/, "");
  }

  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let secret = "";
    const finish = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener("data", onData);
      process.stdout.write("\n");
    };
    const onData = (character) => {
      if (character === "\u0003") {
        finish();
        reject(new Error("Cancelled"));
      } else if (character === "\r" || character === "\n") {
        finish();
        resolve(secret);
      } else if (character === "\u007f" || character === "\b") {
        secret = secret.slice(0, -1);
      } else {
        secret += character;
      }
    };
    process.stdin.on("data", onData);
  });
}

function clientFrom(options) {
  return new HnapClient({
    host: options.host,
    pin: options.pin,
    timeoutMs: Number(options.timeout ?? 10) * 1000,
  });
}

async function probe(options) {
  const host = options.host;
  const response = await fetch(`http://${host}/HNAP1/`, { signal: AbortSignal.timeout(5_000) });
  const text = await response.text();
  const model = xmlValue(text, "ModelName", { required: false });
  if (!response.ok || !model) throw new Error(`No D-Link HNAP device response at ${host} (HTTP ${response.status})`);
  console.log(`HNAP endpoint responded at ${host} (${model}).`);
  if (options.raw) console.log(text);
}

function printNetworks(networks) {
  if (!networks.length) {
    console.log("The device returned no parsed networks. Re-run with --raw to inspect its response.");
    return;
  }
  console.table(networks);
}

async function survey(client, options) {
  await client.startWifiSurvey();
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  const result = await client.wifiSurvey();
  printNetworks(result.networks);
  if (options.raw) console.log(result.rawXml);
  return result.networks;
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (!command || command === "help" || options.help) usage();
  if (!options.host) throw new Error("--host is required");
  if (command === "probe") return probe(options);

  if (!options.pin) throw new Error("--pin is required (the six digits on the S160 label)");
  const client = clientFrom(options);

  if (command === "info") {
    const info = await client.deviceInfo();
    console.log(JSON.stringify({ ...info, rawXml: undefined }, null, 2));
    if (options.raw) console.log(info.rawXml);
    return;
  }

  if (command === "survey") {
    await survey(client, options);
    return;
  }

  if (command === "provision") {
    if (!options.ssid) throw new Error("--ssid is required");
    let bssid = options.bssid;
    if (!bssid) {
      const networks = await survey(client, options);
      const matches = networks.filter((network) => network.ssid === options.ssid);
      if (!matches.length) throw new Error(`The S160 did not see SSID ${JSON.stringify(options.ssid)}`);
      matches.sort((left, right) => Number(right.signal ?? -999) - Number(left.signal ?? -999));
      bssid = matches[0].bssid;
      if (!bssid) throw new Error("The survey did not include a BSSID; pass the router/AP MAC with --bssid");
    }

    console.log(`Target: ${options.ssid} (${bssid})`);
    if (!options.apply) {
      console.log("Dry run only. Add --apply to send Wi-Fi settings to the sensor.");
      return;
    }
    const password = await readSecret("2.4 GHz Wi-Fi password: ");
    if (!password) throw new Error("A WPA2 Wi-Fi password is required");
    const response = await client.provisionWifi({ ssid: options.ssid, bssid, password });
    const result = xmlValue(response, "SetAPClientSettingsResult", { required: false });
    console.log(`Provisioning response: ${result ?? "received"}`);
    console.log("Check for a solid green LED and a DHCP lease; OK only confirms receipt of settings.");
    return;
  }

  if (command === "state") {
    const wet = await client.waterDetected();
    console.log(wet ? "WET" : "DRY");
    process.exitCode = wet ? 2 : 0;
    return;
  }

  if (command === "monitor") {
    const intervalMs = Number(options.interval ?? 5) * 1000;
    let previous;
    while (true) {
      try {
        const wet = await client.waterDetected();
        if (wet !== previous) {
          console.log(`${new Date().toISOString()} ${wet ? "WET" : "DRY"}`);
          previous = wet;
        }
      } catch (error) {
        client.privateKey = undefined;
        console.error(`${new Date().toISOString()} unavailable: ${error.message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
