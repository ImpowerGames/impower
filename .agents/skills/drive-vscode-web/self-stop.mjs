import http from "node:http";
import { isMainThread } from "node:worker_threads";
import { ownerWatch } from "../../../scripts/process-table.mjs";

const { searchParams } = new URL(import.meta.url);
const seconds = Number(searchParams.get("seconds"));
const OPEN_PAGE = "/.driver-open-page";
const holdOpen = `<script>new EventSource("${OPEN_PAGE}")</script>`;

function keepPageConnected(response) {
  const end = response.end;
  response.end = function (body, ...rest) {
    const html = /^text\/html\b/.test(String(response.getHeader("content-type"))) && !response.getHeader("content-encoding");
    if (!html || response.headersSent || !(typeof body === "string" || Buffer.isBuffer(body))) return end.call(this, body, ...rest);
    const encoding = typeof rest[0] === "string" ? rest.shift() : "utf8";
    const page = Buffer.concat([typeof body === "string" ? Buffer.from(body, encoding) : body, Buffer.from(holdOpen)]);
    response.setHeader("content-length", page.length);
    return end.call(this, page, ...rest);
  };
}

if (isMainThread) {
  const inUse = ownerWatch(searchParams.get("file"), JSON.parse(searchParams.get("owners")));
  const pollMs = Math.max(250, Math.min(30_000, (seconds * 1000) / 4));
  let usedAt = Date.now();
  let answering = 0;
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, request, response) {
    if (event !== "request") return emit.apply(this, arguments);
    usedAt = Date.now();
    answering++;
    response.once("close", () => {
      usedAt = Date.now();
      answering--;
    });
    if (request.url === OPEN_PAGE) {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      response.flushHeaders();
      return true;
    }
    if (request.url.split("?")[0] === "/") keepPageConnected(response);
    return emit.apply(this, arguments);
  };
  const poll = async () => {
    if (answering || (await inUse())) usedAt = Date.now();
    if (Date.now() - usedAt >= seconds * 1000) {
      console.log(`self-stop: no session that used this server is running and no page has been open for ${seconds} s; stopping`);
      process.exit(0);
    }
    setTimeout(poll, pollMs).unref();
  };
  setTimeout(poll, pollMs).unref();
}
