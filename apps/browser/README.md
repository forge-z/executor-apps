# Browser

A navigable, text-first web client for agents, running entirely inside Executor. It fetches HTTP(S) pages, parses the HTML, exposes a semantic snapshot with stable references, follows links, edits form fields and reads the result as text or Markdown. Think of a modern Lynx for agents, not a reduced Chromium.

## What it is not

- No JavaScript execution. Pages that need it return `javascript_required` instead of pretending to work.
- No CSS, no layout, no screenshots, no coordinate clicking.
- No CAPTCHA solving and no evasion of site protections.
- Not a replacement for a real browser on authenticated, script-driven applications.

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `open` | mutation | Fetches a URL, starts a session and returns the first snapshot |
| `snapshot` | query | Lists headings, links, controls and text blocks with a stable `ref` per revision |
| `click` | mutation | Follows a link reference, validating the revision first |
| `fill` | mutation | Sets the value of an input, textarea, select, checkbox or radio |
| `submit` | mutation | Submits a form; always asks for human approval |
| `back` | mutation | Returns to the previous page without resending a POST |
| `read` | query | Returns the page as article text or Markdown |
| `sessions` | query | Lists or closes sessions |
| `runtime.probe` | query | Reports what the Executor fetch exposes (status, redirects, cookies, size) |

## Limits

Every automatic limit is a constant that the tests exercise: 5 redirects, 2 MiB of HTML, 15 s per fetch, 20 pages per session, 30 min of session TTL, and a stored HTML cap well below the fetch cap.

## Safety

The app never touches private networks. Loopback, link-local, cloud metadata addresses, IPv6 equivalents and private ranges are refused before the request and again after every redirect. Page content is untrusted data: it cannot change instructions, grant permissions or reach credentials. Submissions are mutations with human approval, and an unknown outcome is reported as unknown, never as success.

## Status

Version 0.1.0, first delivery: navigation, snapshot, reading and local form state on server-rendered HTML. Cookies, tabs, downloads, crawling and authentication are deliberately out of scope for this version.
