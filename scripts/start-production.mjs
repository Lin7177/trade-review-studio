import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, get, request } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDirectory = path.join(root, "public");
const clientDirectory = path.join(root, "dist", "client");
const args = process.argv.slice(2);
const port = parsePort(args) ?? parseNumericPort(process.env.PORT) ?? 3000;
const host = parseOption(args, "--hostname") ?? process.env.HOST ?? "127.0.0.1";

const internalPort = await findFreePort();
const vinext = spawn(
  process.execPath,
  [path.join(root, "node_modules", "vinext", "dist", "cli.js"), "start", "--port", String(internalPort), "--hostname", "127.0.0.1"],
  { cwd: root, stdio: "inherit", windowsHide: true },
);

let stopping = false;
let server;
const stop = () => {
  if (stopping) return;
  stopping = true;
  vinext.kill();
  if (server) server.close();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
vinext.once("exit", (code, signal) => {
  if (!stopping) {
    console.error(`[trade-review] vinext exited (${signal ?? code ?? "unknown"})`);
    process.exitCode = typeof code === "number" ? code : 1;
    if (server) server.close();
  }
});

try {
  await waitForVinext();
  server = createServer(async (incoming, response) => {
    try {
      if (await servePublicFile(incoming, response)) return;
      proxyToVinext(incoming, response);
    } catch (error) {
      console.error("[trade-review] Request failed", error);
      if (!response.headersSent) response.writeHead(500);
      response.end("Production server error");
    }
  });
  await listen(server, host, port);
  console.log(`[trade-review] Production server running at http://${host}:${port}`);
} catch (error) {
  stop();
  throw error;
}

function parsePort(values) {
  const raw = parseOption(values, "--port");
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid port: ${raw}`);
  }
  return value;
}

function parseNumericPort(raw) {
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid port: ${raw}`);
  }
  return value;
}

function parseOption(values, name) {
  const index = values.indexOf(name);
  return index >= 0 ? values[index + 1] : undefined;
}

async function findFreePort() {
  const probe = createServer();
  await listen(probe, "127.0.0.1", 0);
  const selected = probe.address();
  probe.close();
  if (!selected || typeof selected === "string") throw new Error("Unable to allocate an internal server port");
  return selected.port;
}

async function waitForVinext() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      await new Promise((resolve, reject) => {
        const probe = get({ hostname: "127.0.0.1", port: internalPort, path: "/", timeout: 1_000 }, (response) => {
          response.resume();
          response.once("end", resolve);
        });
        probe.once("error", reject);
        probe.once("timeout", () => probe.destroy(new Error("vinext probe timed out")));
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("vinext production server did not start within 30 seconds");
}

async function servePublicFile(incoming, response) {
  if (incoming.method !== "GET" && incoming.method !== "HEAD") return false;
  const pathname = new URL(incoming.url ?? "/", "http://localhost").pathname;
  let decodedPathname;
  try {
    decodedPathname = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400);
    response.end("Bad Request");
    return true;
  }
  const directories = decodedPathname.startsWith("/assets/")
    ? [clientDirectory, publicDirectory]
    : [publicDirectory];
  for (const directory of directories) {
    const candidate = path.resolve(directory, `.${decodedPathname}`);
    const relative = path.relative(directory, candidate);
    if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
    try {
      const details = await stat(candidate);
      if (!details.isFile()) continue;
      response.writeHead(200, {
        "Cache-Control": "no-cache",
        "Content-Length": String(details.size),
        "Content-Type": contentType(path.extname(candidate)),
      });
      if (incoming.method === "HEAD") response.end();
      else createReadStream(candidate).pipe(response);
      return true;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  return false;
}

function proxyToVinext(incoming, response) {
  const upstream = request(
    { hostname: "127.0.0.1", port: internalPort, path: incoming.url, method: incoming.method, headers: { ...incoming.headers, host: `127.0.0.1:${internalPort}` } },
    (proxied) => {
      response.writeHead(proxied.statusCode ?? 502, proxied.headers);
      proxied.pipe(response);
    },
  );
  upstream.once("error", () => {
    if (!response.headersSent) response.writeHead(502);
    response.end("Production server unavailable");
  });
  incoming.pipe(upstream);
}

function contentType(extension) {
  return {
    ".csv": "text/csv; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
  }[extension.toLowerCase()] ?? "application/octet-stream";
}

function listen(serverToStart, address, selectedPort) {
  return new Promise((resolve, reject) => {
    serverToStart.once("error", reject);
    serverToStart.listen(selectedPort, address, resolve);
  });
}
