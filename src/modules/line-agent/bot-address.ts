import branding from "../ansim/branding.json";

// Keep accepting the old call words in existing LINE groups.
const names = [branding.ja, branding.ko, "ドレドレ", "도레도레", "ココソウル", "코코서울"];
const botNames = names.flatMap((name) => [`@${name}`, name]);

export function mentionsBot(text: string): boolean {
  return botNames.some((name) => text.includes(name));
}

export function stripBotName(text: string): string {
  let out = text;
  for (const name of botNames) out = out.split(name).join(" ");
  return out.trim();
}

