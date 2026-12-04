import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";

test("production serves the protected application and its API", async () => {
  const directory = mkdtempSync(join(tmpdir(), "calendar-production-"));
  cpSync("server", join(directory, "server"), { recursive: true });
  cpSync("server.js", join(directory, "server.js"));
  cpSync("package.json", join(directory, "package.json"));
  symlinkSync(join(process.cwd(), "node_modules"), join(directory, "node_modules"), "dir");
  symlinkSync(join(process.cwd(), "dist"), join(directory, "dist"), "dir");
  const reservation = createServer();
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
  const server = spawn(process.execPath, ["server.js"], {
    cwd: directory,
    env: {
      ...process.env,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      SQLITE_DB_PATH: join(directory, "test.sqlite"),
      APP_USERNAME: "trader",
      APP_PASSWORD: "a-strong-test-password",
      APP_PUBLIC_ORIGIN: "https://trading.example.com",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  server.stdout.on("data", (chunk) => { logs += chunk; });
  server.stderr.on("data", (chunk) => { logs += chunk; });
  const stopped = new Promise((resolve) => server.once("exit", resolve));
  const root = `http://127.0.0.1:${port}`;
  const authorization = `Basic ${Buffer.from("trader:a-strong-test-password").toString("base64")}`;
  try {
    let response;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (server.exitCode !== null) throw new Error(`Production server exited: ${logs}`);
      try {
        response = await fetch(`${root}/api/health`);
        break;
      } catch {
        await delay(50);
      }
    }
    assert.ok(response, `Production server did not start: ${logs}`);
    assert.equal(response.status, 401);
    const page = await fetch(`${root}/trading`, { headers: { authorization } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<div id="root">/);
    assert.equal((await fetch(`${root}/api/health`, { headers: { authorization } })).status, 200);
    assert.equal((await fetch(`${root}/api/does-not-exist`, { headers: { authorization } })).status, 404);
    assert.equal((await fetch(`${root}/api/timeline`, {
      method: "POST",
      headers: { authorization, origin: "https://evil.example", "content-type": "application/json" },
      body: "{}",
    })).status, 403);
    assert.equal((await fetch(`${root}/api/timeline`, {
      method: "POST",
      headers: { authorization, origin: "https://trading.example.com", "content-type": "application/json" },
      body: "{}",
    })).status, 200);
  } finally {
    if (server.exitCode === null) server.kill("SIGTERM");
    await stopped;
    rmSync(directory, { recursive: true, force: true });
  }
});
