import "server-only";

import { readFile } from "node:fs/promises";
import { parseClinicPilots } from "./clinic-pilot";
import { parseSponsors } from "../ads/recommend";
import { MAX_DRUG_PHOTO_NAMES, type Clinic, type DrugLookup, type DrugMatch, type DrugPhotoReading } from "./agent";

function photoName(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 160;
}

function printedPhotoName(name: string, strength: unknown) {
  return typeof strength === "string" && strength.trim() && strength.length <= 30 && !/\d/u.test(name.normalize("NFKC"))
    ? `${name} ${strength.trim()}` : name;
}

function photoReading(name: string, match: DrugMatch | null | undefined): DrugPhotoReading {
  if (typeof match?.input !== "string" || (match.input !== name && !match.input.startsWith(name + " "))) return { name };
  const rows = match.status === "ambiguous" && Array.isArray(match.candidate_items) ? match.candidate_items : [];
  const products = rows.flatMap((row) =>
    photoName(row?.name) && /^\d{9}$/.test(row.item_seq) ? [row] : [],
  );
  if (match.status === "found" && match.matched_by === "product_name" && photoName(match.name) && /^\d{9}$/.test(match.item_seq ?? "")) {
    const product = { name: match.name, item_seq: match.item_seq! };
    return { name, candidates: [product.name], products: [product], exactProduct: product };
  }
  return { name, candidates: products.map(({ name }) => name), products };
}

function source(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const { url, checkedAt } = value as { url?: unknown; checkedAt?: unknown };
  if (typeof url !== "string" || typeof checkedAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(checkedAt)) return false;
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:") return false;
  return /(^|\.)(data\.go\.kr|hira\.or\.kr|medicalkorea\.or\.kr|khidi\.or\.kr)$/.test(parsed.hostname);
}

function clinic(value: unknown): value is Clinic {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<Clinic>;
  return typeof row.name === "string" && row.name.trim().length > 0
    && typeof row.address === "string" && row.address.trim().length > 0
    && Array.isArray(row.aliases) && row.aliases.every((alias) => typeof alias === "string")
    && source(row.opening)
    && (row.foreignRegistration === undefined || source(row.foreignRegistration));
}

export function clinicCatalog(path: string | undefined) {
  let catalog: Clinic[] | undefined;
  return async () => {
    if (!path) return [];
    if (catalog) return catalog;
    const rows: unknown = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(rows) || !rows.every(clinic)) throw new Error("Invalid clinic catalog");
    catalog = rows;
    return catalog;
  };
}

export function clinicPilotCatalog(path: string | undefined) {
  if (!path) return undefined;
  return async () => parseClinicPilots(JSON.parse(await readFile(path, "utf8")));
}

/** Sponsored recommendations, read again on each request so an edited file applies without a restart. */
export function sponsorCatalog(path: string | undefined) {
  if (!path) return undefined;
  return async () => parseSponsors(JSON.parse(await readFile(path, "utf8")));
}

export function kusuriLookup(value: string | undefined): DrugLookup | null {
  if (!value) return null;
  const origin = URL.parse(value)?.origin;
  if (!origin || !/^https?:\/\//.test(origin)) throw new Error("Invalid Kusuri URL");
  const post = async (path: string, body: object) => {
    const response = await fetch(new URL(path, origin), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(path.endsWith("/photo") ? 25_000 : path.endsWith("/info") ? 20_000 : 5_000),
    });
    if (!response.ok) throw new Error("Kusuri lookup failed");
    return response.json();
  };
  return {
    async photo(image) {
      const result: { status?: unknown; read?: unknown; drugs?: unknown } = await post(
        "/v1/drug/photo", { image: image.toString("base64") },
      );
      const matches: DrugMatch[] = Array.isArray(result.drugs) ? result.drugs : [];
      // Kusuri returns the lookup rows in the same order as the OCR readings.
      const readings = Array.isArray(result.read)
        ? result.read.slice(0, MAX_DRUG_PHOTO_NAMES).flatMap((row, index) =>
          photoName(row?.name) ? [photoReading(printedPhotoName(row.name, row.strength), matches[index])] : [],
        )
        : [];
      if (readings.length || result.status !== "ok") return readings;
      return matches.slice(0, MAX_DRUG_PHOTO_NAMES).flatMap((row) =>
        photoName(row?.input) ? [photoReading(row.input, row)] : [],
      );
    },
    async match(names) {
      const result = await post("/v1/drug/prescription", { drugs: names });
      return result.status === "ok" && Array.isArray(result.drugs) ? result.drugs : [];
    },
    async info(code) {
      const result = await post("/v1/drug/info", { item_seq: code });
      return (result.status === "ok" || result.status === "no_document") && result.product && Array.isArray(result.ingredients) ? result : null;
    },
  };
}
