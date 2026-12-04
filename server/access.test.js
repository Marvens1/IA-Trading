import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import { productionAccess } from "./access.js";

const config = {
  username: "trader",
  password: "a-strong-test-password",
  publicOrigin: "https://trading.example.com",
};
const app = express();
app.use(productionAccess(config));
app.all("/api/test", (_request, response) => response.json({ ok: true }));
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const root = `http://127.0.0.1:${server.address().port}/api/test`;
const authorization = `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`;
after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

test("production requires credentials and a canonical HTTPS origin", () => {
  assert.throws(() => productionAccess({ ...config, password: "short" }));
  assert.throws(() => productionAccess({ ...config, username: "bad:name" }));
  assert.throws(() => productionAccess({ ...config, publicOrigin: "http://example.com" }));
  assert.throws(() => productionAccess({ ...config, publicOrigin: "https://example.com/" }));
});

test("protects reads and writes and rejects cross-origin changes", async () => {
  const unauthenticated = await fetch(root);
  assert.equal(unauthenticated.status, 401);
  assert.match(unauthenticated.headers.get("www-authenticate"), /^Basic/);
  assert.equal((await fetch(root, { headers: { authorization: "Basic invalid" } })).status, 401);
  assert.equal((await fetch(root, { headers: { authorization } })).status, 200);
  const post = (origin, site) => fetch(root, {
    method: "POST",
    headers: { authorization, origin, "sec-fetch-site": site },
  });
  assert.equal((await post(config.publicOrigin, "same-origin")).status, 200);
  assert.equal((await post("https://evil.example", "cross-site")).status, 403);
  assert.equal((await post("http://localhost:5173", "same-origin")).status, 403);
  assert.equal((await post(config.publicOrigin, "cross-site")).status, 403);
});
