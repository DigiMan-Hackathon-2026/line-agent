/**
 * Process control for Windows (generated for win32; see ../profile.md).
 * Windows tools are called from Node, not the shell, so Git Bash never path-converts `/PID` or `/T`.
 */
import { execFileSync } from "node:child_process";

/**
 * PID listening on `port` in `netstat -ano` output. Read by columns, not by the state word, which is
 * localized: a listener is a TCP row whose foreign address is the wildcard `0.0.0.0:0` / `[::]:0`.
 */
export function parseListeningPid(netstat: string, port: number): number | undefined {
  for (const row of netstat.split(/\r?\n/)) {
    const cols = row.trim().split(/\s+/);
    if (cols.length !== 5 || cols[0] !== "TCP") continue;
    const [, local, foreign, , pid] = cols as [string, string, string, string, string];
    if (local.endsWith(`:${port}`) && /^(0\.0\.0\.0|\[::\]):0$/.test(foreign)) return Number(pid);
  }
  return undefined;
}

/** ParentProcessId from `wmic ... /value`, or the bare number PowerShell prints. */
export function parseParentPid(output: string): number | undefined {
  const value = output.match(/ParentProcessId=(\d+)/)?.[1] ?? output.trim().match(/^(\d+)$/)?.[1];
  return value ? Number(value) : undefined;
}

/** Image name from `tasklist /FI "PID eq N" /FO CSV /NH`. */
export function parseImageName(tasklist: string): string | undefined {
  return tasklist.match(/^"([^"]+)","\d+"/m)?.[1];
}

function run(command: string, args: string[]): string | undefined {
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
}

export function listeningPid(port: number): number | undefined {
  return parseListeningPid(run("netstat", ["-ano"]) ?? "", port);
}

/** wmic first (verified); PowerShell when wmic is absent (removed by default on newer Windows 11). */
export function parentPid(pid: number): number | undefined {
  const wmic = run("wmic", ["process", "where", `ProcessId=${pid}`, "get", "ParentProcessId", "/value"]);
  if (wmic !== undefined) return parseParentPid(wmic);
  const ps = run("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ParentProcessId`]);
  return ps === undefined ? undefined : parseParentPid(ps);
}

export function imageName(pid: number): string | undefined {
  return parseImageName(run("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]) ?? "");
}

/** Kills a process and its children (`taskkill /T /F`). Only ever called with PIDs this skill started. */
export function killTree(pid: number): void {
  execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
}
