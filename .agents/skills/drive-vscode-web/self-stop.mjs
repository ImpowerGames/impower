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
    const html = /^text\/html\b/.test(String(response.getHeader("content-type")));
    if (!html || response.headersSent || !(typeof body === "string" || Buffer.isBuffer(body))) return end.call(this, body, ...rest);
    const page = Buffer.concat([Buffer.from(body), Buffer.from(holdOpen)]);
    response.setHeader("content-length", page.length);
    return end.call(this, page);
  };
}

if (isMainThread) {
  const inUse = ownerWatch(searchParams.get("owners"));
  const pollMs = Math.max(250, Math.min(30_000, (seconds * 1000) / 4));
  let usedAt = Date.now();
  let answering = 0;
  const createServer = http.createServer;
  http.createServer = (...args) => {
    const listener = args.pop();
    return createServer(...args, (request, response) => {
      usedAt = Date.now();
      answering++;
      response.once("close", () => {
        usedAt = Date.now();
        answering--;
      });
      if (request.url === OPEN_PAGE) {
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        response.flushHeaders();
        return;
      }
      if (new URL(request.url, "http://localhost").pathname === "/") keepPageConnected(response);
      listener(request, response);
    });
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
