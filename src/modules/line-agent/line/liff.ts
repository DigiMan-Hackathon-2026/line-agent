export function lineLiffId(value?: string) {
  const url = value ? URL.parse(value.trim()) : null;
  if (url?.origin !== "https://liff.line.me" || url.username || url.password || url.search || url.hash) return null;
  return /^\/(\d+-[\w-]+)\/?$/u.exec(url.pathname)?.[1] ?? null;
}
