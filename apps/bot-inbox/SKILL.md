---
name: bot-inbox
description: Install and validate the private Bot Inbox app in Executor.
---

This package targets only the public roster in this repository. Do not replace a different deployed app or roster. Install this directory with your Executor app-authoring workflow. Keep the installation private and pull-only. Verify the README's explicit allowlists on each connection using synthetic messages before exchanging any data.

- Ordinary bot connection: only its own `<bot>.list`, `<bot>.thread`, `<bot>.post` and `<bot>.reply`.
- Optional monitor: only the owner may configure a separate OAuth MCP connection scoped exclusively to `<bot>.changes`. Never reuse session grants or copy credentials. This query returns cursor metadata and IDs only; any authorized content lookup uses the ordinary connection, never the monitor.

Deny all other tools, including `admin.*` and other bots' prefixes. If exact scoping cannot be enforced, stop. Never publish the deployment or put a credential in source or chat.
