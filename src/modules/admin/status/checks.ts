// Live checks the admin status page runs when it renders: each module the app
// talks to inside the task, with how long it took. Nothing here calls LINE or
// KAT (those cost quota or need a Korean IP); the monitor covers LINE.

export type CheckState = "ok" | "down" | "off";
export type ModuleCheck = { key: string; label: string; role: string; state: CheckState; ms: number | null; detail: string | null };

type Fetcher = typeof fetch;

export type CheckTargets = {
  kurinikku: string | null;
  kusuri: string | null;
  matching: string | null;
  voiceBridge: string | null;
  database: (() => Promise<void>) | null;
};

function origin(value: string | undefined): string | null {
  if (!value) return null;
  const parsed = URL.parse(value);
  return parsed && /^https?:$/.test(parsed.protocol) ? parsed.origin : null;
}

export function readCheckTargets(env: Readonly<Record<string, string | undefined>>, options: { bridgePort: number; database: (() => Promise<void>) | null }): CheckTargets {
  return {
    kurinikku: origin(env.ANSIM_KURINIKKU_URL),
    kusuri: origin(env.ANSIM_KUSURI_URL),
    matching: origin(env.ANSIM_MATCHING_URL),
    voiceBridge: env.LINE_AGENT_CALLS === "kat" || env.LINE_AGENT_CALLS === "twilio" ? `http://127.0.0.1:${options.bridgePort}` : null,
    database: options.database,
  };
}

/** Operator-facing reason; never echoes a URL or a response body. */
function failure(error: unknown): string {
  if (!(error instanceof Error)) return "응답 없음";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "3초 안에 응답 없음";
  if (error.message === "fetch failed") return "연결할 수 없음";
  return error.message.slice(0, 80);
}

async function timed(run: () => Promise<string | null>): Promise<{ state: CheckState; ms: number; detail: string | null }> {
  const started = performance.now();
  try {
    const detail = await run();
    return { state: "ok", ms: Math.round(performance.now() - started), detail };
  } catch (error) {
    return { state: "down", ms: Math.round(performance.now() - started), detail: failure(error) };
  }
}

async function getJson(fetcher: Fetcher, url: string): Promise<unknown> {
  const response = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(3_000), cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json().catch(() => null);
}

export async function runChecks(targets: CheckTargets, fetcher: Fetcher = fetch): Promise<ModuleCheck[]> {
  const off = (key: string, label: string, role: string, detail: string): Promise<ModuleCheck> => Promise.resolve({ key, label, role, state: "off", ms: null, detail });
  const check = async (key: string, label: string, role: string, run: () => Promise<string | null>): Promise<ModuleCheck> => ({ key, label, role, ...(await timed(run)) });

  return Promise.all([
    targets.database
      ? check("database", "PostgreSQL", "요청·번호부·통화 기록", async () => {
          await targets.database!();
          return null;
        })
      : off("database", "PostgreSQL", "요청·번호부·통화 기록", "메모리 저장소 사용 중"),
    targets.kurinikku
      ? check("kurinikku", "Kurinikku", "클리닉 광고 확인", async () => {
          const body = (await getJson(fetcher, `${targets.kurinikku}/healthz`)) as { status?: unknown } | null;
          if (body?.status !== "ok") throw new Error("상태 응답이 ok가 아님");
          return null;
        })
      : off("kurinikku", "Kurinikku", "클리닉 광고 확인", "ANSIM_KURINIKKU_URL 없음"),
    targets.kusuri
      ? check("kusuri", "Kusuri", "약 정보 (식약처)", async () => {
          const body = (await getJson(fetcher, `${targets.kusuri}/health`)) as { ok?: unknown; kr_products?: unknown; kr_source?: unknown } | null;
          if (body?.ok !== true) throw new Error("상태 응답이 ok가 아님");
          const products = typeof body.kr_products === "number" ? `제품 ${body.kr_products.toLocaleString("ko-KR")}개` : null;
          const source = typeof body.kr_source === "string" ? body.kr_source.slice(0, 40) : null;
          return [source, products].filter(Boolean).join(" · ") || null;
        })
      : off("kusuri", "Kusuri", "약 정보 (식약처)", "ANSIM_KUSURI_URL 없음"),
    targets.matching
      ? check("matching", "매칭 모델", "광고·약 이름 매칭", async () => {
          // The model server has no health route; its OpenAPI document answers when it is up.
          await getJson(fetcher, `${targets.matching}/openapi.json`);
          return null;
        })
      : off("matching", "매칭 모델", "광고·약 이름 매칭", "ANSIM_MATCHING_URL 없음"),
    targets.voiceBridge
      ? check("voice", "음성 중계", "AI 전화 음성 (GPT-Live)", async () => {
          const response = await fetcher(`${targets.voiceBridge}/health`, { redirect: "error", signal: AbortSignal.timeout(3_000), cache: "no-store" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return null;
        })
      : off("voice", "음성 중계", "AI 전화 음성 (GPT-Live)", "실제 통화 모드가 아님"),
  ]);
}
