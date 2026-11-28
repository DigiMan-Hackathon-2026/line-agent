import "server-only";

import type { Clinic, ClinicLookup, ClinicSelection, MatchingLookup } from "./agent";

// Opening records bundled with chikumyeon-matching v1.2.1.
const CLINIC_RECORD_DATE = "2025-12-31";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function field(value: unknown, maxLength: number) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length <= maxLength && !/[\r\n]/.test(text) ? text : "";
}

function clinic(value: unknown, id: unknown, checkedAt: unknown): Clinic | null {
  const row = record(value);
  const name = field(row.name, 100);
  const address = field(row.address, 300);
  const identifier = field(id, 256);
  if (!name || !address || !/^[A-Za-z0-9+/=]+$/.test(identifier)
      || typeof checkedAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(checkedAt)) return null;
  const url = new URL("https://www.hira.or.kr/ra/hosp/hospInfoAjax.do");
  url.searchParams.set("isNewWindow", "Y");
  url.searchParams.set("ykiho", identifier);
  return { name, address, aliases: [], opening: { url: url.href, checkedAt } };
}

function matchingClinic(value: unknown) {
  return clinic(value, record(value).ykiho, CLINIC_RECORD_DATE);
}

function drug(value: unknown) {
  const row = record(value);
  const name = field(row.name, 160);
  const item_seq = field(row.item_seq, 9);
  return name && /^\d{9}$/.test(item_seq) ? { name, item_seq } : null;
}

function localPost(value: string, setting: string, timeout: number, token?: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "http:" || url.hostname !== "127.0.0.1"
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${setting} must be a local HTTP origin on 127.0.0.1`);
  }

  return async (path: string, body: object | FormData) => {
    const multipart = body instanceof FormData;
    const response = await fetch(new URL(path, url), {
      method: "POST",
      headers: { ...(multipart ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: multipart ? body : JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error("Matching lookup failed");
    return record(await response.json());
  };
}

async function selectClinic(post: ReturnType<typeof localPost>, selection: ClinicSelection): Promise<Clinic | null> {
  const selected = await post("/v1/clinic/select", { candidate_id: selection.candidateId, reading: selection.reading ?? null });
  const chosen = record(selected.clinic);
  return selected.status === "confirmed" && chosen.id === selection.candidateId ? clinic(chosen, chosen.id, chosen.ref_date) : null;
}

/** Rebuilds a candidate's branch lookup from its stored selection (another worker may have offered it). */
export function kurinikkuSelect(value: string | undefined, token?: string): ((selection: ClinicSelection) => Promise<Clinic | null>) | null {
  if (!value) return null;
  const post = localPost(value, "ANSIM_KURINIKKU_URL", 24_000, token);
  return (selection) => selectClinic(post, selection);
}

function kurinikkuResult(result: Record<string, unknown>, post: ReturnType<typeof localPost>): Awaited<ReturnType<ClinicLookup>> {
  if (result.status === "confirmed") {
    const row = record(result.clinic);
    const confirmed = clinic(row, row.id, row.ref_date);
    if (!confirmed) throw new Error("Invalid confirmed clinic record");
    return { candidates: [confirmed], confirmed };
  }
  if (result.status === "candidates" && Array.isArray(result.candidates)) {
    const candidates = result.candidates.slice(0, 4).flatMap((value: unknown) => {
      const row = record(value);
      const name = field(row.label, 100);
      const address = field(row.address, 300);
      if (!name || !address) return [];
      const candidateId = field(row.id, 256);
      // The selection is plain data so another worker can make the same request later.
      const selection: ClinicSelection | undefined = /^[A-Za-z0-9+/=]+$/u.test(candidateId)
        ? { candidateId, reading: result.reading ?? null } : undefined;
      const select = selection ? () => selectClinic(post, selection) : undefined;
      return [{ name, address, select, selection }];
    });
    return { candidates, confirmed: null };
  }
  if (result.status === "not_found" || result.status === "read_failed") return { candidates: [], confirmed: null };
  throw new Error("Clinic lookup unavailable");
}

export function kurinikkuLookup(value: string | undefined, token?: string): ClinicLookup | null {
  if (!value) return null;
  const post = localPost(value, "ANSIM_KURINIKKU_URL", 24_000, token);
  return async (text) => {
    if (text.length > 2000) return { candidates: [], confirmed: null };
    const address = /\s+(?=서울(?:특별시|시)?\s|[가-힣]{1,8}구\s+\S+\s+\d)/u.exec(text);
    return kurinikkuResult(await post("/v1/clinic/identify-reading", {
      clinic_name: address ? text.slice(0, address.index).trim() : text,
    }), post);
  };
}

export function kurinikkuPhotoLookup(value: string | undefined, token?: string) {
  if (!value) return null;
  const post = localPost(value, "ANSIM_KURINIKKU_URL", 25_000, token);
  return async (image: Buffer) => {
    const prefix = image.subarray(0, 8).toString("hex");
    const type = prefix === "89504e470d0a1a0a" ? "image/png"
      : prefix.startsWith("ffd8ff") ? "image/jpeg"
      : image.subarray(0, 4).toString() === "RIFF" && image.subarray(8, 12).toString() === "WEBP" ? "image/webp"
      : null;
    if (!type) return { candidates: [], confirmed: null };
    const form = new FormData();
    form.append("image", new Blob([new Uint8Array(image)], { type }), "photo");
    return kurinikkuResult(await post("/v1/clinic/identify-image", form), post);
  };
}

export function chikumyeonLookup(value: string | undefined): MatchingLookup | null {
  if (!value) return null;
  const post = localPost(value, "ANSIM_MATCHING_URL", 3_000);

  return {
    async clinic(text) {
      if (text.length > 2000) return { candidates: [], confirmed: null };
      const result = await post("/clinic", { text, top_k: 4 });
      const blocked = record(result.blocked);
      const status = result.card_code;
      if (blocked.out_of_scope === true || (status !== "confirm" && status !== "brand_confirm" && status !== "candidates")) {
        return { candidates: [], confirmed: null };
      }
      const rows = status === "brand_confirm" ? result.branches : result.candidates;
      const confirmed = status === "confirm" && blocked.out_of_scope === false
        && blocked.branch_unclear === false && blocked.short_acronym === false ? matchingClinic(result.top1) : null;
      const candidates = (Array.isArray(rows) ? rows : []).slice(0, 4).map(matchingClinic).filter((row) => row !== null);
      return { candidates: candidates.length ? candidates : confirmed ? [confirmed] : [], confirmed };
    },
    async drug(name) {
      if (name.length > 160) return null;
      const result = await post("/drug", { front: name, top_k: 3 });
      if (result.card_code !== "confirm" && result.card_code !== "candidates") return null;
      const candidate_items = (Array.isArray(result.candidates) ? result.candidates : []).slice(0, 3).map(drug).filter((row) => row !== null);
      const top = result.card_code === "confirm" && result.source === "model" ? drug(result.top1) : null;
      return top
        ? { input: name, status: "found", matched_by: "product_name", ...top, candidate_items }
        : { input: name, status: "candidates", candidate_items };
    },
  };
}
