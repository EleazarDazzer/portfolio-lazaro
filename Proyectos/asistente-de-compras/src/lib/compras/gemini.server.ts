import { reserveGeminiCall } from "./quota.server";
// Llamadas directas a Gemini Developer API. Solo servidor; la clave nunca sale de aquí.
const MODEL_DEFAULT = "gemini-3.1-flash-lite";
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 8;
export const RETRY_MS = 1500;
export const TIMEOUT_MS = 30_000;
const MAX_GLOBAL_PER_HOUR = 120;
const hits = new Map<string, number[]>();
let globalHits: number[] = [];

/** Límite orientativo en memoria (por instancia del servidor). */
export function rateLimit(ip: string): string | null {
  const now = Date.now();
  globalHits = globalHits.filter((t) => now - t < 3_600_000);
  if (globalHits.length >= MAX_GLOBAL_PER_HOUR) return "La demo pública ha alcanzado su límite por hora. Prueba más tarde o usa la calculadora.";
  const list = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) return "Has alcanzado el límite de 8 consultas cada 10 minutos de esta demo.";
  list.push(now); hits.set(ip, list); globalHits.push(now);
  if (hits.size > 5000) hits.clear();
  return null;
}

/** Acepta el nombre documentado y el nombre con el que el propietario guardó el secreto. */
export const geminiKey = () => process.env["GEMINI_API_KEY"] || process.env["Gemini_Api"] || "";
export const hasGeminiKey = () => Boolean(geminiKey());

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };
export type Content = { role: string; parts: Part[] };
export async function geminiJson(system: string, input: Part[] | Content[], schema: object): Promise<unknown> {
  const key = geminiKey();
  if (!key) throw new Error("NO_KEY");
  const model = process.env["GEMINI_MODEL"] || MODEL_DEFAULT;
  const send = () => {
    if (!reserveGeminiCall()) throw new Error("QUOTA");
    return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: input.length && "role" in (input[0] as object) ? input : [{ role: "user", parts: input }],
        generationConfig: { temperature: 0, maxOutputTokens: 1000, responseMimeType: "application/json", responseSchema: schema },
      }),
      // Un proveedor colgado no debe dejar la oferta «Leyendo…» indefinidamente.
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((e: unknown) => { if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) throw new Error("BUSY"); throw e; });
  };
  let res = await send();
  // 503 = saturación temporal del modelo: un único reintento tras una pausa breve.
  if (res.status === 503) { await new Promise((r) => setTimeout(r, RETRY_MS)); res = await send(); }
  if (!res.ok) { console.error("Gemini error", res.status); throw new Error(res.status === 503 ? "BUSY" : "PROVIDER"); }
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  return JSON.parse(text);
}
