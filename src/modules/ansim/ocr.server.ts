import "server-only";

import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { readImageText } from "../line-agent/ocr.server";

function readWithVision(binary: string, image: Buffer): Promise<string | null> {
  return new Promise((resolve) => {
    const child = execFile(binary, [], { timeout: 8_000, maxBuffer: 16_384 }, (error, stdout) => {
      resolve(error ? null : stdout.trim().slice(0, 2000) || null);
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(image);
  });
}

export function ansimImageReader(binary: string | undefined) {
  const enableVision = process.platform === "darwin" && binary && isAbsolute(binary);
  return async (image: Buffer) => {
    if (enableVision) {
      const text = await readWithVision(binary, image);
      if (text) return text;
    }
    return readImageText(image, true);
  };
}
