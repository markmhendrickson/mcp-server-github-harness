#!/usr/bin/env node
/**
 * render-grants.mjs — convert config/grants.swarm.json (Neotoma's
 * `agents grants import` format) into the array format consumed by the
 * HARNESS_GRANTS_JSON env var.
 *
 * Usage:
 *   node scripts/render-grants.mjs                       # prints to stdout
 *   node scripts/render-grants.mjs > .env.grants         # capture to file
 *   eval "export HARNESS_GRANTS_JSON='$(node scripts/render-grants.mjs --inline)'"
 *
 * Drop the result into your local .env or 1Password entry. Re-run any
 * time grants.swarm.json changes.
 *
 * Once neotoma#932 lands, this script becomes obsolete — grants will load
 * from Neotoma directly.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SOURCE = join(__dirname, "..", "config", "grants.swarm.json");

const inline = process.argv.includes("--inline");
const config = JSON.parse(readFileSync(SOURCE, "utf-8"));

const grants = Object.values(config.agents ?? {}).map((agent) => ({
  match_sub: agent.match.sub,
  match_iss: agent.match.iss,
  status: agent.status ?? "active",
  capabilities: agent.capabilities ?? [],
}));

const out = JSON.stringify(grants, null, inline ? 0 : 2);
process.stdout.write(out);
if (!inline) process.stdout.write("\n");
