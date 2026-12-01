import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { server } from "./server.mjs";

let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function postRaw(body) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

async function post(text) {
  return postRaw(JSON.stringify({ text }));
}

test("serves the homepage when the URL has query parameters", async () => {
  const response = await fetch(`${baseUrl}/?utm_source=regression-test`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  assert.match(await response.text(), /Разбор входящих заявок/);
});

test("returns a valid response for all supported topics", async (t) => {
  for (const [text, expected] of [
    ["Где моя доставка?", "delivery"],
    ["Цена услуги?", "pricing"],
    ["Здравствуйте, вопрос по заказу", "other"],
  ]) {
    await t.test(expected, async () => {
      const response = await post(text);
      const body = await response.json();
      assert.equal(response.status, 200);
      assert.deepEqual(Object.keys(body).sort(), ["draft", "status", "topic"]);
      assert.equal(body.status, "ready");
      assert.equal(body.topic, expected);
      assert.equal(typeof body.draft, "string");
      assert.ok(body.draft.trim());
    });
  }
});

test("rejects invalid input with the exact 400 response", async (t) => {
  for (const [name, body] of [
    ["empty", JSON.stringify({ text: "" })],
    ["whitespace", JSON.stringify({ text: "  \n " })],
    ["missing", JSON.stringify({})],
    ["number", JSON.stringify({ text: 42 })],
    ["null", JSON.stringify({ text: null })],
    ["malformed JSON", "{"],
  ]) {
    await t.test(name, async () => {
      const response = await postRaw(body);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { status: "invalid_input" });
    });
  }
});

test("converts model failures and invalid results to manual review", async (t) => {
  for (const marker of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    await t.test(marker, async () => {
      const response = await post(`please check ${marker}`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: "manual_review", topic: null, draft: null });
    });
  }
});

test("returns within a reasonable bound when the model times out", async () => {
  const started = performance.now();
  const response = await post("[timeout]");
  const elapsed = performance.now() - started;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "manual_review", topic: null, draft: null });
  assert.ok(elapsed < 800, `timeout response took ${elapsed.toFixed(0)} ms`);
});
