// The price of one paid request, in one place: the API, the MCP server, the monitor and the examples all read it here.
// The texts (openapi.json, landing.html, skill.md, the docs) name it too; test/discovery.test.mjs fails if one says something else.
export const PRICE_ATOMIC = "1000"; // USDC has 6 decimals
export const PRICE_USDC = "0.001";
