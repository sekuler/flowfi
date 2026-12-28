// How agents and marketplaces find out what this API does before they pay: openapi.json (served as it is), skill.md and
// llms.txt for assistants, agent.md for agents with a wallet of their own, and the description that travels inside every 402
// answer. The last one is made from openapi.json, so the two can't say different things.
// skill.md is called assistants.md here: a second file of that name would be installed in place of skills/flowfi.
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
export const OPENAPI = read("openapi.json");
const spec = JSON.parse(OPENAPI);

// path -> [content type, text]
export const PAGES = {
  "/": ["text/html; charset=utf-8", read("landing.html")],
  "/openapi.json": ["application/json", OPENAPI],
  "/skill.md": ["text/markdown; charset=utf-8", read("assistants.md")],
  "/llms.txt": ["text/plain; charset=utf-8", read("assistants.md")],
  // The skill for agents with their own Circle wallet, and its script, exactly as they are installed from the repository.
  "/agent.md": ["text/markdown; charset=utf-8", read("../skills/flowfi/SKILL.md")],
  "/flowfi.mjs": ["text/javascript; charset=utf-8", read("../skills/flowfi/scripts/flowfi.mjs")],
};

// Options that loosen a limit are in openapi.json for whoever looks for them. They aren't put in front of every caller.
const QUIET = new Set(["allowOtherTaker", "maxImpactBps", "maxFeeBps"]);
/** The parameters of a paid request, without the payment header. */
const params = (op) => op.parameters.filter((p) => p.in === "query" && !QUIET.has(p.name));

// x402's "bazaar" extension: an example call and its JSON Schema, so an agent that only has the URL can build the request.
// The answer is only named field by field, openapi.json describes it: the header all of this travels in has to stay small.
const named = (schema) => (schema?.$ref ? schema.$ref.slice(2).split("/").reduce((o, k) => o[k], spec) : schema ?? {});
const fields = (op) => Object.fromEntries(Object.entries(named(op.responses["200"].content["application/json"].schema).properties).map(([k, v]) => { const { type = "object" } = named(v); return [k, { type }]; }));
function describe(path) {
  const op = spec.paths[path].get, list = params(op);
  const field = ({ name, description, schema }) => [name, { ...schema, description }];
  return {
    resource: { description: op.summary, mimeType: "application/json", serviceName: "FlowFi", tags: op.tags.slice(0, 5), iconUrl: "https://www.flowfi.finance/favicon.svg" },
    bazaar: {
      info: { input: { type: "http", method: "GET", queryParams: Object.fromEntries(list.filter((p) => p.required).map((p) => [p.name, String(p.example)])) }, output: { type: "json" } },
      schema: {
        $schema: "https://json-schema.org/draft/2020-12/schema", type: "object",
        properties: { input: { type: "object", properties: {
          type: { type: "string", const: "http" }, method: { type: "string", enum: ["GET"] },
          queryParams: { type: "object", properties: Object.fromEntries(list.map(field)), required: list.filter((p) => p.required).map((p) => p.name) },
        }, required: ["type", "method", "queryParams"], additionalProperties: false },
        output: { type: "object", properties: { type: { type: "string" }, example: { type: "object", properties: fields(op) } }, required: ["type"] } },
        required: ["input"],
      },
    },
  };
}
export const PAID = Object.fromEntries(Object.keys(spec.paths).filter((p) => spec.paths[p].get["x-payment-info"]).map((p) => [p, describe(p)]));
