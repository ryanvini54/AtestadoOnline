import type { IncomingMessage, ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { handleCrmHttpRequest } from "../../crm/server/http-server.ts";

async function bridgeWebRequestToCrm(request: Request): Promise<Response> {
  const method = request.method.toUpperCase();
  const parsedUrl = new URL(request.url);
  const targetUrl = `${parsedUrl.pathname}${parsedUrl.search}`;

  const rawBuffer =
    method === "GET" || method === "HEAD" || method === "OPTIONS"
      ? Buffer.alloc(0)
      : Buffer.from(await request.arrayBuffer());

  const stream = new PassThrough();
  const headersObj: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headersObj[key.toLowerCase()] = value;
  });
  if (!headersObj.host) {
    headersObj.host = parsedUrl.host;
  }

  const forwarded = headersObj["x-forwarded-for"];
  const remoteAddress = forwarded ? forwarded.split(",")[0]?.trim() || "127.0.0.1" : "127.0.0.1";

  const nodeReq = Object.assign(stream, {
    method,
    url: targetUrl,
    headers: headersObj,
    socket: { remoteAddress },
  }) as unknown as IncomingMessage;

  if (rawBuffer.length > 0) stream.end(rawBuffer);
  else stream.end();

  const resHeaders = new Map<string, string | string[]>();
  const chunks: Buffer[] = [];
  let statusCode = 200;

  let resolveEnd!: () => void;
  const ended = new Promise<void>((resolve) => {
    resolveEnd = resolve;
  });

  const nodeRes = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(code: number) {
      statusCode = code;
    },
    setHeader(name: string, value: string | string[]) {
      resHeaders.set(name.toLowerCase(), value);
    },
    getHeader(name: string) {
      return resHeaders.get(name.toLowerCase());
    },
    end(data?: string | Buffer) {
      if (data !== undefined) {
        chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8"));
      }
      resolveEnd();
    },
  } as unknown as ServerResponse;

  await handleCrmHttpRequest(nodeReq, nodeRes);
  await ended;

  const outHeaders = new Headers();
  for (const [k, v] of resHeaders.entries()) {
    if (Array.isArray(v)) {
      for (const item of v) outHeaders.append(k, item);
    } else {
      outHeaders.set(k, v);
    }
  }

  const bodyBytes = method === "HEAD" ? null : Buffer.concat(chunks);
  return new Response(bodyBytes, {
    status: statusCode,
    headers: outHeaders,
  });
}

export const Route = createFileRoute("/api/v1/crm/$")({
  server: {
    handlers: {
      GET: async ({ request }) => bridgeWebRequestToCrm(request),
      POST: async ({ request }) => bridgeWebRequestToCrm(request),
      PATCH: async ({ request }) => bridgeWebRequestToCrm(request),
      OPTIONS: async ({ request }) => bridgeWebRequestToCrm(request),
    },
  },
});
