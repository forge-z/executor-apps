---
name: tv-tracker-install
description: Install and verify TV Tracker on Executor.
version: 0.1.0
author: forge-z
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [executor, tv, installation]
---

Human documentation is also available in [Brazilian Portuguese](README.pt-BR.md).

# Install TV Tracker

## When to use

Use when asked to deploy or verify this repository’s TV Tracker app.

## Prerequisites

Use a trusted revision of this repository and an authorized Executor management connection. Confirm the target workspace if unclear. The app requires no provider accounts or API keys.

## Procedure

1. Read Executor’s `app-authoring` skill and its `deploy.md` reference. Discover the deployment tool and its inputs through Executor MCP `search` and `describe`. Check that the target supports `apps` at the version pinned in [package.json](package.json).
2. Create a new app named `TV Tracker` or use the name the user provided. If the name already exists, report the existing app and obtain authorization before updating it. Send these files relative to this directory.

   - `index.ts`
   - `package.json`
   - `schema.ts`
   - `show.ts`
   - `migrations/0001_tv_tracker.sql`
   - `migrations/0002_episodes.sql`
   - `ui/assets.d.ts`
   - `ui/index.html`
   - `ui/main.tsx`
   - `ui/style.css`

## Verification

Read back the app ID and active deployment. On a fresh installation, call `listShows`, `listSuggestions`, and `listEpisodes` with `{}` and confirm each returns an empty array.

If authorized to write test data, open the app UI, add a test show, open **Episodes**, select **Add episode**, and mark the episode as watched. Reload and check that the checkbox stays selected. Report the active deployment and the checks performed.
