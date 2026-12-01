import assert from "node:assert/strict";
import test from "node:test";

async function render({ path = "/", accept = "text/html", assets } = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept } }),
    { ASSETS: { fetch: assets ?? (async () => new Response("Not found", { status: 404 })) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the review-contract gateway", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="zh-CN">/);
  assert.match(html, /<title>Trade Review Studio · 转债日内交易复盘终端<\/title>/i);
  assert.match(html, /SELECT REVIEW CONTRACT/);
  assert.match(html, /普通模式/);
  assert.match(html, /cb_intraday_rank_t0/);
  assert.match(html, /CSV只在浏览器本地解析/);
  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.doesNotMatch(html, /Your site is taking shape|Building your site/);
});

test("serves local sample data through the worker asset boundary", async () => {
  const sample = "datetime,instrument_id,side,quantity,match_price,fee\n";
  const response = await render({
    path: "/sample/account_trade.csv",
    accept: "text/csv",
    assets: async (request) => {
      if (new URL(request.url).pathname === "/sample/account_trade.csv") {
        return new Response(sample, {
          status: 200,
          headers: { "content-type": "text/csv; charset=utf-8" },
        });
      }
      return new Response("Not found", { status: 404 });
    },
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/csv\b/i);
  assert.equal(await response.text(), sample);
});
