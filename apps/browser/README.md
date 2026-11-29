English · [Português](README.pt-BR.md)

# Browser

A navigable, text-first web client for agents, running entirely inside Executor.
It fetches HTTP(S) pages, parses the HTML, exposes a semantic snapshot with
stable references, follows links, edits form fields and reads the result as text
or Markdown. Think of a modern Lynx for agents, not a reduced Chromium.

## Install

There is no separate installation skill for Browser yet. Deploy the app files in
this directory as an Executor app, then open the app's tools through MCP.

Browser uses `apps@0.0.1-beta.143` and depends on `linkedom`. Keep the versions
pinned in `package.json`; do not replace the SDK pin with `apps@latest`. The app
needs no provider accounts, API keys or third-party credentials.

## What it is not

- No JavaScript execution. JavaScript-only links or buttons return
  `javascript_required` instead of pretending to work.
- No CSS, no layout, no screenshots, no coordinate clicking.
- No CAPTCHA solving and no evasion of site protections.
- Not a replacement for a real browser on authenticated, script-driven applications.

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `open` | mutation | Opens a public HTTP(S) URL, creating or reusing a session |
| `snapshot` | query | Lists headings, links, controls and text blocks with a stable `ref` per revision |
| `click` | mutation | Follows a link reference, validating the session and revision first |
| `fill` | mutation | Sets local state for a supported input, textarea, select, checkbox or radio without submitting |
| `submit` | mutation | Submits a form; always asks for human approval |
| `back` | mutation | Returns to the previous page from stored history without refetching or resending a POST |
| `read` | query | Returns the page as article text, normalized text or simple Markdown |
| `sessions.list` | query | Lists active sessions with current URLs, but no page bodies or cookies |
| `sessions.close` | mutation | Closes one session and invalidates its snapshots and refs |
| `runtime.probe` | query | Reports status, redirect, cookie-count, size and timing metadata, never cookie values |

## Limits

The automatic limits are constants in `src/limits.ts`, and the tests exercise
them: 5 redirects, 2 MiB of fetched HTML, 15 seconds per fetch, 20 pages per
session, 30 minutes of session TTL, 512 KiB of stored HTML per page, and 200
elements per snapshot page.

## Safety

The app never touches private networks. Loopback, link-local, cloud metadata
addresses, IPv6 equivalents and private ranges are refused before the request
and again after every redirect. Page content is untrusted data: it cannot change
instructions, grant permissions or reach credentials. Submissions are mutations
with human approval, and an unknown outcome is reported as unknown, never as
success.

## Verification

With dependencies installed, run `npm run test` from `apps/browser`. The suite
has 30 cases at the time of writing. It compiles the app and runs it against the
Executor SDK host with disposable SQLite and synthetic fetch responses; no
network or credentials are needed.

After deployment, open the app through MCP and check:

1. `open` on a normal public page returns `status: "ok"` with an `httpStatus`.
   Call `snapshot` with the returned `sessionId`; elements inside a landmark
   carry `region` (for example `nav`, `main` or `footer`).
2. `open` on a URL whose server answers 404 or 5xx returns
   `status: "http_error"`. `detail` carries the exact HTTP status, such as
   `http_404` or `http_500`. When no existing `sessionId` was supplied, the
   result has no `sessionId` and starts no session.
3. `sessions.list` shows the active session. `sessions.close` with its
   `sessionId` returns `status: "closed"` and ends it; a later `snapshot` with
   that id returns `status: "invalid_session"`.

## Status

Version 0.1.0, first delivery: navigation, snapshot, reading and local form
state on server-rendered HTML. Cookies, tabs, downloads, crawling and
authentication are deliberately out of scope for this version.
