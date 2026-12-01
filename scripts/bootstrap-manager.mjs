import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { stdin, stderr } from "node:process";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { isNewPassword, normalizeUsername } from "../src/lib/auth/inputs.ts";
import { localSupabaseSettings } from "./supabase-local.mjs";

export async function bootstrapManager(admin, username, password) {
  const canonicalUsername = normalizeUsername(username);
  if (!canonicalUsername || !isNewPassword(password)) {
    throw new Error("Provide a valid username and a strong password of at least 12 characters.");
  }

  const { data, error: authError } = await admin.auth.admin.createUser({
    email: `${randomUUID()}@staff.scratch-and-win.invalid`, password, email_confirm: true,
  });
  if (authError || !data.user) throw new Error("Supabase Auth could not create the account.");

  const id = data.user.id;
  const { error } = await admin.rpc("scr02_register_account", {
    p_target: id, p_username: canonicalUsername,
  });
  if (error) {
    const lookup = await admin.from("profiles").select("id").eq("id", id).maybeSingle();
    if (!lookup.error && !lookup.data) await admin.auth.admin.deleteUser(id);
    throw new Error(error.code === "23505"
      ? "The initial manager or username already exists."
      : "Supabase could not register the initial manager.");
  }
  return id;
}

async function promptForManager() {
  if (!stdin.isTTY || !stderr.isTTY) throw new Error("Use an interactive terminal for manager setup.");
  const { url, secretKey } = localSupabaseSettings();
  const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });

  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (hidden) done();
      else stderr.write(chunk, encoding, done);
    },
  });
  const prompt = createInterface({ input: stdin, output, terminal: true });
  try {
    const username = await prompt.question("Manager username: ");
    hidden = true;
    stderr.write("Manager password (hidden): ");
    const password = await prompt.question("");
    stderr.write("\nRepeat password (hidden): ");
    const confirmation = await prompt.question("");
    stderr.write("\n");
    if (password !== confirmation) throw new Error("Passwords do not match.");
    await bootstrapManager(admin, username, password);
    console.log("Initial local manager created.");
  } finally {
    prompt.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await promptForManager().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
