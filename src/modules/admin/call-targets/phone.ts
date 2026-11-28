// Korean phone numbers for the KAT call list. KAT dials domestic numbers only,
// so everything is stored as +82 E.164 and shown back in the domestic form.

const SEOUL = /^02\d{7,8}$/;
const AREA = /^0(?:3[1-3]|4[1-4]|5[1-5]|6[1-4])\d{7,8}$/;
const MOBILE = /^01[016789]\d{7,8}$/;
const INTERNET = /^070\d{8}$/;
const BUSINESS = /^1[5689]\d{6}$/; // 1588-xxxx style; KAT cannot take these as +82 numbers

/** "02-123-4567", "010 1234 5678", "+82 10-1234-5678" → "+82…"; null when it is not a dialable Korean number. */
export function normalizeKoreanPhone(input: string): string | null {
  const compact = input.trim().replace(/[\s().-]/g, "");
  if (!/^\+?\d+$/.test(compact)) return null;
  let domestic: string;
  if (compact.startsWith("+82")) domestic = `0${compact.slice(3).replace(/^0/, "")}`;
  else if (compact.startsWith("+")) return null;
  else domestic = compact;
  if (BUSINESS.test(domestic)) return null;
  if (!(SEOUL.test(domestic) || AREA.test(domestic) || MOBILE.test(domestic) || INTERNET.test(domestic))) return null;
  return `+82${domestic.slice(1)}`;
}

/** "+821012345678" → "010-1234-5678", "+8221234567" → "02-123-4567". */
export function formatKoreanPhone(e164: string): string {
  const domestic = `0${e164.replace(/^\+82/, "")}`;
  const area = domestic.startsWith("02") ? 2 : 3;
  const head = domestic.slice(0, area);
  const rest = domestic.slice(area);
  const middle = rest.length === 8 ? 4 : 3;
  return `${head}-${rest.slice(0, middle)}-${rest.slice(middle)}`;
}

/** Keeps the area code and the last four digits: "010-****-5678". */
export function maskKoreanPhone(e164: string): string {
  const [head, middle, tail] = formatKoreanPhone(e164).split("-");
  return `${head}-${"*".repeat(middle?.length ?? 4)}-${tail}`;
}

/** Mobile numbers are people, not clinics; the list shows them with a warning. */
export function isMobilePhone(e164: string): boolean {
  return /^\+821[016789]/.test(e164);
}
