// Self-contained local acceptance test. Requires Chrome, Python deps and npm ci.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const python = process.env.SMOKE_PYTHON || "python";
const scratch = await mkdtemp(path.join(tmpdir(), "trade-review-smoke-"));
const children = [];
async function requireFree(port) {
  const listener = createServer();
  await new Promise((resolve, reject) => listener.once("error", reject).listen(port, resolve));
  await new Promise(resolve => listener.close(resolve));
}
function run(cmd, args) {
  const child = spawn(cmd, args, { cwd: root, stdio: "inherit", windowsHide: true });
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({code, signal}));
  });
  children.push({child, done});
  return done;
}
async function ready(url) {
  for (let i = 0; i < 90; i++) {
    try { if ((await fetch(url, {signal: AbortSignal.timeout(2500)})).ok) return; } catch { /* still starting */ }
    await delay(500);
  }
  throw new Error("Server did not start: " + url);
}
try {
  await requireFree(3000);
  await requireFree(43121);
  const gen = spawnSync(python, ["examples/synthetic-report/generate_min01_fixture.py", "--output", scratch], { cwd:root, stdio:"inherit" });
  if (gen.error) throw gen.error;
  assert.equal(gen.status, 0, "fixture generation");
  run(python, ["-m", "evidence_service.server"]);
  run(process.execPath, process.env.SMOKE_PRODUCTION === "1"
    ? ["scripts/start-production.mjs"] : ["node_modules/vinext/dist/cli.js", "dev"]);
  await Promise.all([ready("http://127.0.0.1:43121/health"), ready("http://localhost:3000")]);
  const result = spawnSync(process.execPath, ["scripts/browser-smoke.mjs"], { cwd:root, stdio:"inherit",
    env:{ ...process.env, SMOKE_URL:"http://localhost:3000", SMOKE_REPORT:path.join(scratch, "report") } });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, "browser acceptance");
} finally {
  for (const {child} of children) child.kill();
  await Promise.allSettled(children.map(({done}) => done));
  await rm(scratch, { recursive:true, force:true, maxRetries:3 });
}
