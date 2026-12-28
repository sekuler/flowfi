// What marketplaces, Circle's CLI and assistants see before anybody pays: the 402 for every kind of first look, openapi.json,
// skill.md, and that every text names the same price.
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { harness, PAY_TO } from "./harness.mjs";
import { PRICE_ATOMIC, PRICE_USDC } from "../price.mjs";

const PORT = 18407, B = `http://127.0.0.1:${PORT}`, h = harness(PORT), { set, calls, sign, get } = h;
before(async () => { set(); await h.start(); });
beforeEach(() => { set(); h.clearCalls(); });
after(() => h.stop());

const spec = JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8"));
const PAID = ["/v1/quote", "/v1/swap", "/v1/bridge", "/v1/earn/deposit", "/v1/earn/withdraw"], FREE = ["/v1/bridge/status", "/v1/earn", "/v1/earn/position", "/health"];
const terms = (r) => JSON.parse(Buffer.from(r.headers.get("payment-required"), "base64").toString());
let n = 0; const ask = (path, init = {}) => fetch(B + path, { ...init, headers: { "X-Forwarded-For": `10.7.0.${n++ % 250}`, ...init.headers } });
const example = (path) => `${path}?${new URLSearchParams(spec.paths[path].get.parameters.filter((p) => p.required).map((p) => [p.name, p.example]))}`;

test("the price is the same everywhere", async () => {
  assert.equal(Number(PRICE_USDC) * 1e6, Number(PRICE_ATOMIC));
  assert.equal((await (await ask("/health")).json()).priceUsdc, PRICE_USDC);
  const docs = new URL("../../site-docs/", import.meta.url), pages = readdirSync(docs, { recursive: true }).map(String).filter((f) => f.endsWith(".md") && !f.includes("node_modules") && !f.includes("changelog") && !f.endsWith("releases.md")).map((f) => `site-docs/${f}`);
  for (const f of ["agent-api/openapi.json", "agent-api/landing.html", "agent-api/assistants.md", "skills/flowfi/SKILL.md", "skills/flowfi/scripts/flowfi.mjs", "src/assistantText.ts", "src/components/AssistantModal.tsx", "agent-mcp/tools.mjs", "src/components/LandingAgents.tsx", "README.md", "site-docs/.vitepress/theme/HomePage.vue", ...pages])
    for (const [, sum] of readFileSync(new URL(`../../${f}`, import.meta.url), "utf8").matchAll(/(0\.0+1)\d* USDC/g)) assert.equal(sum, PRICE_USDC, f);
});

for (const path of PAID) test(`${path}: a first look without parameters, with the example, and with HEAD all get the terms`, async () => {
  for (const [p, init] of [[path, {}], [`${path}?from=&amount=`, {}], [example(path), {}], [path, { method: "HEAD" }]]) {
    const r = await ask(p, init); assert.equal(r.status, 402, p);
    const t = terms(r); assert.equal(t.x402Version, 2); assert.equal(t.resource.url, `${B}${path}`); assert.ok(t.resource.description.length > 20);
    assert.deepEqual(t.accepts.map((a) => [a.scheme, a.network, a.amount, a.payTo]), [["exact", "eip155:5042", PRICE_ATOMIC, PAY_TO], ["exact", "eip155:8453", PRICE_ATOMIC, PAY_TO]]);
    if (init.method !== "HEAD") assert.deepEqual(await r.json(), t, "the body says the same as the header");
    assert.ok(r.headers.get("payment-required").length < 6000, "small enough for every client");
  }
  assert.equal(calls("work").length + calls("settle").length, 0, "looking costs us nothing");
});
test("the terms say how to call, and don't offer the options that loosen a limit", async () => {
  for (const path of PAID) {
    const { extensions } = terms(await ask(path)), { info, schema } = extensions.bazaar, input = schema.properties.input.properties.queryParams;
    assert.ok(Object.keys(schema.properties.output.properties.example.properties).length >= 5, "the answer is described too");
    assert.equal(info.input.method, "GET"); assert.deepEqual(Object.keys(info.input.queryParams), input.required);
    assert.equal(info.required, undefined, "an extension marked as required would stop Circle's CLI from paying");
    assert.equal((await ask(`${path}?${new URLSearchParams(info.input.queryParams)}`)).status, 402, "the example is a valid request");
    assert.doesNotMatch(JSON.stringify(extensions), /allowOtherTaker|maxImpact|maxFee/);
  }
});
test("a request with a mistake is told so before it is asked to pay", async () => {
  for (const p of ["/v1/quote?from=USDC&to=USDC&amount=1", "/v1/swap?from=USDC&to=EURC&amount=1", "/v1/bridge?token=USDC", "/v1/earn/deposit?vault=x&amount=1"]) { const r = await ask(p); assert.equal(r.status, 400, p); assert.equal(r.headers.get("payment-required"), null); }
});
test("paying without parameters gets an error, not a charge", async () => { assert.equal((await get("/v1/quote", await sign())).status, 400); assert.equal(calls("settle").length, 0); });
test("other methods are sent to GET, and a HEAD never pays", async () => {
  for (const path of [...PAID, "/v1/earn", "/openapi.json", "/skill.md", "/"]) { const r = await ask(path, { method: "POST", body: "{}" }); assert.equal(r.status, 405, path); assert.match(r.headers.get("allow"), /GET/); }
  assert.equal((await ask(example("/v1/quote"), { method: "HEAD", headers: { "PAYMENT-SIGNATURE": await sign() } })).status, 402); assert.equal(calls("settle").length, 0);
  assert.equal((await ask("/v1/nothing", { method: "POST" })).status, 404);
});
test("what x402 clients send back from the terms doesn't go on to Circle", async () => {
  const { extensions, resource } = terms(await ask("/v1/quote")); assert.ok(extensions.bazaar && resource.tags);
  assert.equal((await get(example("/v1/quote"), await sign({ resource, extensions: { ...extensions, other: { info: { x: "y".repeat(3000) } } } }))).status, 200);
  const [sent] = calls("settle"); assert.deepEqual(sent.extensions, ["payment-identifier"]); assert.deepEqual(sent.resource, { url: resource.url, description: resource.description, mimeType: resource.mimeType });
  for (const odd of ["x", 5, [], null]) assert.equal((await get(example("/v1/quote"), await sign({ resource: odd }))).status, 200);
});

test("openapi.json declares price, protocol and access for every request", async () => {
  const live = await (await ask("/openapi.json")).json(); assert.deepEqual(live, spec);
  assert.deepEqual(Object.keys(spec.paths).sort(), [...PAID, ...FREE].sort());
  for (const p of PAID) assert.deepEqual(spec.paths[p].get["x-payment-info"], { price: { mode: "fixed", currency: "USD", amount: PRICE_USDC }, protocols: [{ x402: {} }] }, p);
  for (const p of FREE) { assert.equal(spec.paths[p].get["x-payment-info"], undefined, p); assert.notEqual((await ask(p)).status, 402, p); }
  for (const p of [...PAID, ...FREE]) { const o = spec.paths[p].get; assert.deepEqual(o.security, [], p); for (const q of o.parameters ?? []) { assert.ok(q.description, `${p} ${q.name}`); if (q.required) assert.ok(q.example !== undefined, `${p} ${q.name}`); } }
  assert.ok(spec.info["x-guidance"].length > 200 && spec.info["x-guidance"].length < 3200);
});
test("the instructions for assistants are there, and every request in them is a real one", async () => {
  const r = await ask("/skill.md"), text = await r.text(); assert.equal(r.status, 200); assert.match(r.headers.get("content-type"), /text\/markdown/);
  assert.equal(await (await ask("/llms.txt")).text(), text);
  const wallet = "0x000000000000000000000000000000000000dEaD", rows = [...text.matchAll(/`(\/v1\/[\w/]+\?[^`]+)`/g)].map((m) => m[1].replaceAll("<wallet>", wallet).replaceAll("<hash>", `0x${"ab".repeat(32)}`));
  assert.ok(rows.length >= 6); for (const p of rows) { const s = (await ask(p)).status; assert.ok(p.includes("position") || p.includes("status") ? ![400, 402, 404].includes(s) : s === 402, `${p}: ${s}`); }
});
