---
name: skills-backup
description: Use when installing Skills Backup or backing up, finding and restoring agent skills.
version: 0.1.0
author: forge-z
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [executor, skills, backup]
---

# Skills Backup

Versioned backup of agent skills (SKILL.md plus supporting files), with facets that let an agent find a skill by project, application, kind of use and purpose.

## When to Use

Use when asked to deploy this app, to back up one or more skills, to find a skill by what it is for, or to restore an earlier version of a skill.

## Install

1. Read Executor's app-authoring skill. Confirm the organization with context.get and run appManagement.list so you do not reuse an existing name or slug.
2. Check that the organization supports the `apps` version pinned in `package.json`. If it does not, stop and report the mismatch rather than changing the pin during installation.
3. Create the app with appManagement.create using only `index.ts`, `package.json` and `migrations/0001_init.sql`, then deploy the same files with appManagement.deploy.
4. Verify that appManagement.list shows an activeVersion and that requirements has sql true and no accounts. No provider account is needed.
5. On bot connections expose save, search, facets, get and history. Keep remove off bot connections: it deletes every version and asks for approval.

## Facets

- agent: owner profile (hermes, ares, atena, artemis, pi-bot).
- project: product or repository served (pega-oferta, usinagem360, afiliado).
- application: system operated (coolify, executor, github, zoho, instabox).
- usage: kind of use (ops, deploy, debug, research, writing, review, publishing).
- purpose: one sentence on what the skill is for.
- tags: free labels.

All facets except purpose are stored as lowercase slugs. Run facets first and reuse an existing value instead of inventing a synonym. The agent facet is a filter, not an access boundary between profiles.

## Tools

- save: back up a skill; a new version is kept only when content or files changed (created, stored or unchanged). Send the full file set each time: omitting files saves an empty set. Omitted facets are kept. A nonempty description in the frontmatter takes precedence over the previous description if no explicit description is supplied.
- search: filter by facets and free text; returns metadata only.
- facets: vocabulary in use with counts, plus skills still without facets.
- get: content and files of the latest or a given version.
- history: versions of one skill.
- remove: delete a skill and its versions (asks for approval).

Restoring means calling get and writing content and files back into the skill folder.

## Verification

Save a test skill twice (created, then unchanged), change one line (stored, version 2), find it with search and read version 1 back with get. Ask the owner to remove the test entry: remove needs an approval prompt.
