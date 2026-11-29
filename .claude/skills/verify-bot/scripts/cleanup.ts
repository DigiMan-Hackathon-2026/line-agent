/**
 * Cleanup: stop only the server and tunnel recorded in .verify-bot/run.json, and only if each PID still
 * belongs to the program this skill started. Never kills by name. Evidence in artifacts/ is kept.
 *
 *   npx tsx .claude/skills/verify-bot/scripts/cleanup.ts
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { BOT_ROOT, PORT, clearState, errorText, listeningPid, readState, sleep, stopOwned } from "./common.js";

async function waitForFreePort(timeoutMs: number): Promise<number | undefined> {
  const deadline = Date.now() + timeoutMs;
  let owner = listeningPid(PORT);
  while (owner !== undefined && Date.now() < deadline) {
    await sleep(500);
    owner = listeningPid(PORT);
  }
  return owner;
}

async function main(): Promise<void> {
  const state = readState();
  if (!state) {
    console.info("nothing to clean (no .verify-bot/run.json)");
    return;
  }

  console.info(`server PID ${state.serverPid}: ${stopOwned(state.serverPid, "server")}`);
  console.info(`tunnel PID ${state.tunnelPid}: ${stopOwned(state.tunnelPid, "tunnel")}`);

  const owner = await waitForFreePort(5000);
  if (owner !== undefined) throw new Error(`port ${PORT} still used by PID ${owner}; inspect it before killing`);
  clearState();

  const artifacts = join(BOT_ROOT, "artifacts");
  const kept = existsSync(artifacts) ? readdirSync(artifacts).length : 0;
  console.info(`port ${PORT} free; evidence kept in artifacts/ (${kept} entries)`);
}

main().catch((error: unknown) => {
  console.error(`cleanup failed: ${errorText(error)}`);
  process.exit(1);
});
