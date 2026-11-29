import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseImageName, parseListeningPid, parseParentPid } from "./proc.js";

describe("parseListeningPid (netstat -ano)", () => {
  const netstat = [
    "  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       8300",
    "  TCP    [::]:3000              [::]:0                 LISTENING       8300",
    "  TCP    0.0.0.0:30001          0.0.0.0:0              LISTENING       999",
    "  TCP    127.0.0.1:3000         127.0.0.1:52000        ESTABLISHED     8300",
  ].join("\r\n");

  it("returns the pid listening on the exact port", () => {
    assert.equal(parseListeningPid(netstat, 3000), 8300);
  });

  it("returns undefined when nothing listens", () => {
    assert.equal(parseListeningPid(netstat, 4000), undefined);
  });

  it("does not depend on the localized state word", () => {
    const german = "  TCP    0.0.0.0:3000           0.0.0.0:0              ABHÖREN         8300";
    assert.equal(parseListeningPid(german, 3000), 8300);
  });

  it("ignores connections that are not listeners", () => {
    const only = "  TCP    127.0.0.1:3000         127.0.0.1:52000        ESTABLISHED     8300";
    assert.equal(parseListeningPid(only, 3000), undefined);
  });
});

describe("parseParentPid (wmic /value or a bare number)", () => {
  it("reads ParentProcessId", () => {
    assert.equal(parseParentPid("\r\r\nParentProcessId=4120\r\r\n"), 4120);
  });

  it("reads PowerShell's bare number", () => {
    assert.equal(parseParentPid("4120\r\n"), 4120);
  });

  it("returns undefined for an unknown process", () => {
    assert.equal(parseParentPid("No Instance(s) Available."), undefined);
  });
});

describe("parseImageName (tasklist /FO CSV /NH)", () => {
  it("reads the image name", () => {
    assert.equal(parseImageName('"node.exe","8300","Console","1","51,200 K"\r\n'), "node.exe");
  });

  it("returns undefined when no task matches", () => {
    assert.equal(parseImageName("INFO: No tasks are running which match the specified criteria.\r\n"), undefined);
  });
});
