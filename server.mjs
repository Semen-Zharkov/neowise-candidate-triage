import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const topics = new Set(["delivery", "pricing", "other"]);
const manualReview = { status: "manual_review", topic: null, draft: null };

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function handleTriage(request, response) {
  let input;
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }
  if (!input || typeof input.text !== "string" || !input.text.trim()) {
    return json(response, 400, { status: "invalid_input" });
  }

  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Model timed out"));
      }, 300);
    });
    const output = await Promise.race([classify(input.text, { signal: controller.signal }), timeout]);
    const result = JSON.parse(output);
    if (!result || !topics.has(result.topic) || typeof result.draft !== "string" || !result.draft.trim()) {
      return json(response, 200, manualReview);
    }
    return json(response, 200, { status: "ready", topic: result.topic, draft: result.draft.trim() });
  } catch {
    return json(response, 200, manualReview);
  } finally {
    clearTimeout(timer);
  }
}

export const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://127.0.0.1").pathname;
  if (request.method === "GET" && pathname === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || pathname !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  await handleTriage(request, response);
});

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  server.listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
