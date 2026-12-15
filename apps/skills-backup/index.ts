import {
  array,
  defineApp,
  mutation,
  number,
  object,
  query,
  record,
  router,
  string,
  type MutationContext,
  type QueryContext,
} from "apps";
import { always } from "apps/operations/approval";

const requirements = {};
type Read = QueryContext<typeof requirements>;
type Write = MutationContext<typeof requirements>;

const MAX_CONTENT = 300000;
const MAX_FILES = 100;
const MAX_FILES_TOTAL = 2000000;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

type SkillRow = {
  id: number;
  agent: string;
  name: string;
  description: string;
  project: string;
  application: string;
  usage: string;
  purpose: string;
  tags: string;
  version: number;
  created_at: string;
  updated_at: string;
};

const ALLOWED = "abcdefghijklmnopqrstuvwxyz0123456789-_.:/";

// Keys and facets are slugs so the same project is never filed under two spellings.
function label(value: string, field: string, required: boolean): string {
  const s = value.trim().toLowerCase().replace(/\s+/g, "-");
  if (s.length === 0) {
    if (required) throw new Error(field + " is required.");
    return "";
  }
  if (s.length > 80)
    throw new Error(field + " must have at most 80 characters.");
  for (const ch of s)
    if (!ALLOWED.includes(ch))
      throw new Error(
        field + " accepts only a-z, 0-9, - _ . : / (got " + value + ").",
      );
  return s;
}

function tagList(tags: string[]): string[] {
  const out = new Set<string>();
  for (const t of tags) {
    const s = label(t, "tag", false);
    if (s) out.add(s);
  }
  if (out.size > 30) throw new Error("At most 30 tags.");
  return [...out].sort();
}

function frontmatterDescription(content: string): string {
  if (!content.startsWith("---")) return "";
  const end = content.indexOf("\n---", 3);
  if (end < 0) return "";
  for (const line of content.slice(3, end).split("\n")) {
    const t = line.trim();
    if (t.startsWith("description:"))
      return t
        .slice(12)
        .trim()
        .replace(/^["']|["']$/g, "");
  }
  return "";
}

function parseTags(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function summary(row: SkillRow) {
  return {
    agent: row.agent,
    name: row.name,
    description: row.description,
    project: row.project,
    application: row.application,
    usage: row.usage,
    purpose: row.purpose,
    tags: parseTags(row.tags),
    version: row.version,
    updatedAt: row.updated_at,
  };
}

const agentField = string({
  minLength: 1,
  description:
    "Agent or profile that owns the skill: hermes, ares, atena, artemis, pi-bot...",
});
const nameField = string({
  minLength: 1,
  description: "Skill name (slug), e.g. pega-oferta-ops.",
});

const save = mutation(
  {
    description:
      "Back up one skill. Stores a new version only when SKILL.md or a supporting file changed (status created | stored | unchanged). Metadata you pass replaces the stored value; metadata you omit is kept. project = product/repo it serves (pega-oferta, usinagem360); application = system or service it operates (coolify, executor, github, zoho); usage = kind of use (ops, deploy, debug, research, writing, review); purpose = one sentence on what it is for; tags = free labels. description defaults to the SKILL.md frontmatter.",
    input: object({
      agent: agentField,
      name: nameField,
      content: string({ minLength: 1, description: "Full SKILL.md text." }),
      files: record(string()).optional(),
      description: string().optional(),
      project: string().optional(),
      application: string().optional(),
      usage: string().optional(),
      purpose: string().optional(),
      tags: array(string()).optional(),
      note: string().optional(),
    }),
  },
  async (ctx: Write, input) => {
    const agent = label(input.agent, "agent", true);
    const name = label(input.name, "name", true);
    if (input.content.length > MAX_CONTENT)
      throw new Error("SKILL.md larger than " + MAX_CONTENT + " characters.");
    const files = input.files ?? {};
    const paths = Object.keys(files).sort();
    if (paths.length > MAX_FILES)
      throw new Error("At most " + MAX_FILES + " supporting files.");
    let total = 0;
    for (const p of paths) {
      if (p.startsWith("/") || p.split("/").includes(".."))
        throw new Error(
          "File paths must be relative to the skill folder: " + p,
        );
      total += String(files[p]).length;
    }
    if (total > MAX_FILES_TOTAL)
      throw new Error(
        "Supporting files exceed " + MAX_FILES_TOTAL + " characters.",
      );
    const filesJson = JSON.stringify(
      Object.fromEntries(paths.map((p) => [p, String(files[p])])),
    );
    const now = new Date().toISOString();
    const note = (input.note ?? "").trim().slice(0, 500);

    return ctx.sql.transaction((tx) => {
      const cur = tx
        .exec<SkillRow>(
          "SELECT * FROM skills WHERE agent = ? AND name = ?",
          agent,
          name,
        )
        .toArray()[0];
      const pick = (
        v: string | null | undefined,
        field: string,
        old: string | undefined,
      ) =>
        v === undefined || v === null ? (old ?? "") : label(v, field, false);
      const description =
        (input.description ?? "").trim() ||
        frontmatterDescription(input.content) ||
        cur?.description ||
        "";
      const project = pick(input.project, "project", cur?.project);
      const application = pick(
        input.application,
        "application",
        cur?.application,
      );
      const usage = pick(input.usage, "usage", cur?.usage);
      const purpose =
        input.purpose === undefined || input.purpose === null
          ? (cur?.purpose ?? "")
          : input.purpose.trim().slice(0, 500);
      const tags = input.tags
        ? JSON.stringify(tagList(input.tags))
        : (cur?.tags ?? "[]");

      if (cur) {
        const last = tx
          .exec<{ content: string; files: string }>(
            "SELECT content, files FROM skill_versions WHERE skill_id = ? AND version = ?",
            cur.id,
            cur.version,
          )
          .one();
        const same = last.content === input.content && last.files === filesJson;
        const version = same ? cur.version : cur.version + 1;
        tx.exec(
          "UPDATE skills SET description = ?, project = ?, application = ?, usage = ?, purpose = ?, tags = ?, version = ?, updated_at = ? WHERE id = ?",
          description,
          project,
          application,
          usage,
          purpose,
          tags,
          version,
          same ? cur.updated_at : now,
          cur.id,
        );
        if (same) return { status: "unchanged", agent, name, version };
        tx.exec(
          "INSERT INTO skill_versions (skill_id, version, content, files, note, saved_at) VALUES (?, ?, ?, ?, ?, ?)",
          cur.id,
          version,
          input.content,
          filesJson,
          note,
          now,
        );
        return { status: "stored", agent, name, version };
      }

      tx.exec(
        "INSERT INTO skills (agent, name, description, project, application, usage, purpose, tags, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
        agent,
        name,
        description,
        project,
        application,
        usage,
        purpose,
        tags,
        now,
        now,
      );
      const id = tx
        .exec<{ id: number }>(
          "SELECT id FROM skills WHERE agent = ? AND name = ?",
          agent,
          name,
        )
        .one().id;
      tx.exec(
        "INSERT INTO skill_versions (skill_id, version, content, files, note, saved_at) VALUES (?, 1, ?, ?, ?, ?)",
        id,
        input.content,
        filesJson,
        note,
        now,
      );
      return { status: "created", agent, name, version: 1 };
    });
  },
);

const search = query(
  {
    description:
      "Find backed-up skills. Combine any filters (agent, project, application, usage, tag) with free text; every word of text must appear in the name, description, purpose, facets, tags or SKILL.md. Returns metadata only; use get for the content. Call facets first to see which projects, applications, usages and tags exist.",
    input: object({
      text: string().optional(),
      agent: string().optional(),
      project: string().optional(),
      application: string().optional(),
      usage: string().optional(),
      tag: string().optional(),
      limit: number().optional(),
    }),
  },
  async (ctx: Read, input) => {
    const where: string[] = [];
    const args: (string | number)[] = [];
    for (const field of ["agent", "project", "application", "usage"] as const) {
      const v = input[field];
      if (v) {
        where.push("s." + field + " = ?");
        args.push(label(v, field, false));
      }
    }
    if (input.tag) {
      where.push("instr(s.tags, ?) > 0");
      args.push(JSON.stringify(label(input.tag, "tag", false)));
    }
    const words = (input.text ?? "")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8);
    for (const w of words) {
      where.push(
        "instr(lower(s.name || ' ' || s.description || ' ' || s.project || ' ' || s.application || ' ' || s.usage || ' ' || s.purpose || ' ' || s.tags || ' ' || v.content), ?) > 0",
      );
      args.push(w);
    }
    const limit = Math.min(
      Math.max(Math.trunc(input.limit ?? DEFAULT_LIMIT), 1),
      MAX_LIMIT,
    );
    const first = words[0] ?? "";
    const rows = ctx.sql
      .exec<SkillRow & { rank: number }>(
        "SELECT s.*, CASE WHEN ? <> '' AND instr(s.name, ?) > 0 THEN 0 ELSE 1 END AS rank FROM skills s JOIN skill_versions v ON v.skill_id = s.id AND v.version = s.version" +
          (where.length ? " WHERE " + where.join(" AND ") : "") +
          " ORDER BY rank, s.updated_at DESC LIMIT ?",
        first,
        first,
        ...args,
        limit,
      )
      .toArray();
    return { count: rows.length, items: rows.map(summary) };
  },
);

const facets = query(
  {
    description:
      "List the agents, projects, applications, usages and tags in use, with how many skills carry each. Use it to discover the vocabulary before searching or tagging a new skill.",
    input: object({ agent: string().optional() }),
  },
  async (ctx: Read, input) => {
    const rows = input.agent
      ? ctx.sql
          .exec<SkillRow>(
            "SELECT * FROM skills WHERE agent = ?",
            label(input.agent, "agent", false),
          )
          .toArray()
      : ctx.sql.exec<SkillRow>("SELECT * FROM skills").toArray();
    const count = (values: string[]) => {
      const m = new Map<string, number>();
      for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
      return [...m]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([value, n]) => ({ value, count: n }));
    };
    return {
      total: rows.length,
      agents: count(rows.map((r) => r.agent)),
      projects: count(rows.map((r) => r.project)),
      applications: count(rows.map((r) => r.application)),
      usages: count(rows.map((r) => r.usage)),
      tags: count(rows.flatMap((r) => parseTags(r.tags))),
      untagged: rows
        .filter((r) => !r.project && !r.application && !r.usage)
        .map((r) => r.agent + "/" + r.name),
    };
  },
);

const get = query(
  {
    description:
      "Return one backed-up skill: metadata, SKILL.md and supporting files. version picks an older version; omit it for the latest. found false when it does not exist.",
    input: object({
      agent: agentField,
      name: nameField,
      version: number().optional(),
    }),
  },
  async (ctx: Read, input) => {
    const agent = label(input.agent, "agent", true);
    const name = label(input.name, "name", true);
    const row = ctx.sql
      .exec<SkillRow>(
        "SELECT * FROM skills WHERE agent = ? AND name = ?",
        agent,
        name,
      )
      .toArray()[0];
    if (!row) return { found: false, agent, name };
    const version = input.version ?? row.version;
    const v = ctx.sql
      .exec<{ content: string; files: string; note: string; saved_at: string }>(
        "SELECT content, files, note, saved_at FROM skill_versions WHERE skill_id = ? AND version = ?",
        row.id,
        version,
      )
      .toArray()[0];
    if (!v) return { found: false, agent, name, version };
    return {
      found: true,
      ...summary(row),
      version,
      latestVersion: row.version,
      savedAt: v.saved_at,
      note: v.note,
      content: v.content,
      files: JSON.parse(v.files) as Record<string, string>,
    };
  },
);

const history = query(
  {
    description:
      "List the saved versions of one skill, newest first, with date, note and size.",
    input: object({ agent: agentField, name: nameField }),
  },
  async (ctx: Read, input) => {
    const agent = label(input.agent, "agent", true);
    const name = label(input.name, "name", true);
    const rows = ctx.sql
      .exec<{
        version: number;
        saved_at: string;
        note: string;
        size: number;
        files: number;
      }>(
        "SELECT v.version, v.saved_at, v.note, length(v.content) AS size, length(v.files) AS files FROM skill_versions v JOIN skills s ON s.id = v.skill_id WHERE s.agent = ? AND s.name = ? ORDER BY v.version DESC",
        agent,
        name,
      )
      .toArray();
    return { agent, name, versions: rows };
  },
);

const remove = mutation(
  {
    description:
      "Delete a skill and all its versions from the backup. Requires approval.",
    input: object({ agent: agentField, name: nameField }),
    approval: always(),
  },
  async (ctx: Write, input) => {
    const agent = label(input.agent, "agent", true);
    const name = label(input.name, "name", true);
    return ctx.sql.transaction((tx) => {
      const row = tx
        .exec<{ id: number }>(
          "SELECT id FROM skills WHERE agent = ? AND name = ?",
          agent,
          name,
        )
        .toArray()[0];
      if (!row) return { status: "not_found", agent, name };
      tx.exec("DELETE FROM skill_versions WHERE skill_id = ?", row.id);
      tx.exec("DELETE FROM skills WHERE id = ?", row.id);
      return { status: "deleted", agent, name };
    });
  },
);

export default defineApp(requirements, {
  tools: router({ save, search, facets, get, history, remove }),
});
