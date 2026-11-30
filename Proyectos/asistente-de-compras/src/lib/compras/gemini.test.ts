import { afterEach, test } from "node:test";
import { strictEqual, deepStrictEqual, rejects } from "node:assert";
import { geminiJson, hasGeminiKey } from "./gemini.server";

process.env.GEMINI_QUOTA_DB = ":memory:";
const realFetch = globalThis.fetch;
const realKey = process.env["GEMINI_API_KEY"];
afterEach(() => { globalThis.fetch = realFetch; if (realKey === undefined) delete process.env["GEMINI_API_KEY"]; else process.env["GEMINI_API_KEY"] = realKey; });

test("sin clave no llama a Gemini", async () => {
  delete process.env["GEMINI_API_KEY"]; const alias = process.env["Gemini_Api"]; delete process.env["Gemini_Api"];
  let called = false; globalThis.fetch = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
  strictEqual(hasGeminiKey(), false);
  await rejects(geminiJson("s", [{ text: "x" }], {}), /NO_KEY/);
  strictEqual(called, false); if (alias !== undefined) process.env["Gemini_Api"] = alias;
});

test("respuesta correcta simulada se devuelve como JSON", async () => {
  process.env["GEMINI_API_KEY"] = "clave-de-prueba";
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    strictEqual((init.headers as Record<string, string>)["x-goog-api-key"], "clave-de-prueba");
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"supplier":"Prueba"}' }] } }] }));
  }) as unknown as typeof fetch;
  deepStrictEqual(await geminiJson("s", [{ text: "x" }], {}), { supplier: "Prueba" });
});

test("error del proveedor simulado no expone detalles", async () => {
  process.env["GEMINI_API_KEY"] = "clave-de-prueba";
  const err = console.error; console.error = () => {};
  globalThis.fetch = (async () => new Response("quota exceeded", { status: 429 })) as unknown as typeof fetch;
  await rejects(geminiJson("s", [{ text: "x" }], {}), /PROVIDER/);
  console.error = err;
});

test("503 temporal: reintenta una vez y devuelve la respuesta", async () => {
  process.env["GEMINI_API_KEY"] = "clave-de-prueba"; let n = 0;
  globalThis.fetch = (async () => { n++; return n === 1 ? new Response("{}", { status: 503 }) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"ok\":1}" }] } }] })); }) as unknown as typeof fetch;
  deepStrictEqual(await geminiJson("s", [{ text: "x" }], {}), { ok: 1 }); strictEqual(n, 2);
});
test("503 persistente: error BUSY tras un solo reintento", async () => {
  process.env["GEMINI_API_KEY"] = "clave-de-prueba"; let n = 0;
  globalThis.fetch = (async () => { n++; return new Response("{}", { status: 503 }); }) as unknown as typeof fetch;
  await rejects(geminiJson("s", [{ text: "x" }], {}), /BUSY/); strictEqual(n, 2);
});
