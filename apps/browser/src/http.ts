import { FETCH_TIMEOUT_MS, MAX_HTML_BYTES, MAX_REDIRECTS } from "./limits.js";
import { checkHttpDestination, isPrivateAddressRefusal } from "./security.js";

export type FetchFailure =
  | { ok: false; status: "invalid_input" | "blocked_destination" | "too_large" | "timeout" | "too_many_redirects" | "network_error" | "http_error" | "unknown_outcome"; bytes: number; elapsedMs: number }
  | { ok: false; status: "unsupported_action"; detail: string; bytes: number; elapsedMs: number };
export type FetchedDocument = {
  ok: true;
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  redirected: boolean;
  redirectCount: number;
  html: string;
  bytes: number;
  elapsedMs: number;
  headerNames: string[];
  hasGetSetCookie: boolean;
  setCookieCount: number;
};
export type FetchDocumentResult = FetchedDocument | FetchFailure;
export type FetchContext = { fetch: typeof fetch; signal: AbortSignal };
export type FetchMethod = "GET" | "POST";

type BodyRead = { bytes: Uint8Array; complete: boolean; read: number };

async function boundedBody(response: Response, signal: AbortSignal, maxBytes: number): Promise<BodyRead> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), complete: true, read: 0 };
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  let read = 0;
  let complete = false;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) {
        complete = true;
        break;
      }
      read += chunk.value.byteLength;
      const remaining = bytes.length - length;
      const prefix = chunk.value.subarray(0, Math.max(0, remaining));
      bytes.set(prefix, length);
      length += prefix.byteLength;
      if (chunk.value.byteLength > remaining) break;
    }
    return { bytes: bytes.subarray(0, length), complete, read };
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!complete) cancel();
    reader.releaseLock();
  }
}

function redirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function headerMetadata(headers: Headers) {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const cookies = typeof getSetCookie === "function" ? getSetCookie.call(headers) : undefined;
  const names = [...headers.keys()];
  const visibleCookieHeaders = names.filter(name => name.toLowerCase() === "set-cookie").length;
  return {
    hasGetSetCookie: typeof getSetCookie === "function",
    setCookieCount: cookies ? cookies.length : visibleCookieHeaders,
    headerNames: [...new Set(names)].sort(),
  };
}

function failure(status: FetchFailure["status"], started: number, bytes = 0, detail?: string): FetchFailure {
  const elapsedMs = Math.max(0, Math.round(performance.now() - started));
  return detail === undefined
    ? { ok: false, status, bytes, elapsedMs } as FetchFailure
    : { ok: false, status, detail, bytes, elapsedMs } as FetchFailure;
}

export async function fetchDocument(
  ctx: FetchContext,
  initialUrl: string,
  options: { method?: FetchMethod; body?: string; contentType?: string; acceptHttpError?: boolean } = {},
  maxBytes = MAX_HTML_BYTES,
): Promise<FetchDocumentResult> {
  const started = performance.now();
  const first = checkHttpDestination(initialUrl);
  if (!first.ok) return failure(first.reason, started);
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = AbortSignal.any([ctx.signal, timeout]);
  let current = first.url;
  let method: FetchMethod = options.method ?? "GET";
  let body = options.body;
  let followed = 0;
  let totalRead = 0;

  for (;;) {
    const checked = checkHttpDestination(current.href);
    if (!checked.ok) return failure(checked.reason, started, totalRead);
    let response: Response;
    try {
      const headers: Record<string, string> = { accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1" };
      if (options.contentType && body !== undefined) headers["content-type"] = options.contentType;
      response = await ctx.fetch(checked.url, {
        method,
        redirect: "manual",
        headers,
        ...(body === undefined ? {} : { body }),
        signal,
      });
    } catch (error) {
      if (timeout.aborted) return failure("timeout", started, totalRead);
      if (isPrivateAddressRefusal(error)) return failure("blocked_destination", started, totalRead);
      return failure(ctx.signal.aborted ? "unknown_outcome" : "network_error", started, totalRead);
    }

    if (redirectStatus(response.status)) {
      const location = response.headers.get("location");
      if (response.body) void response.body.cancel().catch(() => {});
      if (!location) return failure("unknown_outcome", started, totalRead);
      if (followed >= MAX_REDIRECTS) return failure("too_many_redirects", started, totalRead);
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return failure("unsupported_action", started, totalRead, "invalid_redirect_location");
      }
      const checkedNext = checkHttpDestination(next.href);
      if (!checkedNext.ok) return failure(checkedNext.reason, started, totalRead);
      followed++;
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
        method = "GET";
        body = undefined;
      }
      current = checkedNext.url;
      continue;
    }

    if (response.status >= 400 && options.acceptHttpError !== true) {
      if (response.body) void response.body.cancel().catch(() => {});
      return failure("http_error", started, totalRead, `http_${response.status}`);
    }

    try {
      const received = await boundedBody(response, signal, maxBytes);
      totalRead += received.read;
      if (!received.complete) return failure("too_large", started, totalRead);
      const metadata = headerMetadata(response.headers);
      return {
        ok: true,
        requestedUrl: initialUrl,
        finalUrl: current.href,
        httpStatus: response.status,
        redirected: followed > 0,
        redirectCount: followed,
        html: new TextDecoder().decode(received.bytes),
        bytes: received.read,
        elapsedMs: Math.max(0, Math.round(performance.now() - started)),
        ...metadata,
      };
    } catch {
      if (timeout.aborted) return failure("timeout", started, totalRead);
      return failure(ctx.signal.aborted ? "unknown_outcome" : "network_error", started, totalRead);
    }
  }
}
