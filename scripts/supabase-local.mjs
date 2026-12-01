import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const cli = ["exec", "--yes", "--package", "supabase@3.4.0", "--", "supabase"];
const commands = {
  start: ["start", "--output", "json"],
  status: ["status"],
  reset: ["db", "reset", "--no-seed"],
  test: ["test", "db"],
  lint: ["db", "lint", "--schema", "public,private", "--fail-on", "warning"],
  advisors: ["db", "advisors"],
  list: ["migration", "list"],
  stop: ["stop"],
};

function localCliEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("SUPABASE_")),
  );
}

function runCli(args, options) {
  const npmScript = process.env.npm_execpath;
  const executable = npmScript ? process.execPath : "npm";
  const prefix = npmScript ? [npmScript, ...cli] : cli;
  return spawnSync(executable, [...prefix, ...args], { env: localCliEnv(), ...options });
}

export function isLocalSupabaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      && url.origin === value;
  } catch {
    return false;
  }
}

export function localSupabaseSettings() {
  const result = runCli(["status", "-o", "json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0) throw new Error("Start the scratch-and-win local Supabase stack first.");
  const { API_URL: url, PUBLISHABLE_KEY: publishableKey, SECRET_KEY: secretKey } = JSON.parse(result.stdout);
  if (!isLocalSupabaseUrl(url) || !publishableKey || !secretKey) {
    throw new Error("Supabase CLI did not return local development settings.");
  }
  return { url, publishableKey, secretKey };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const action = process.argv[2];
  const args = Object.hasOwn(commands, action) && commands[action];
  if (!args || process.argv.length !== 3) {
    console.error(`Choose one local action: ${Object.keys(commands).join(", ")}`);
    process.exitCode = 1;
  } else {
    const result = runCli(args, {
      stdio: action === "start" ? ["ignore", "ignore", "inherit"] : "inherit",
    });
    process.exitCode = result.status ?? 1;
    if (action === "start" && result.status === 0) console.log("Local scratch-and-win Supabase stack started.");
  }
}
