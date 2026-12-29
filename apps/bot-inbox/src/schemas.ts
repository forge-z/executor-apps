import { array, jsonSchema, number, object, string, type Schema } from "apps";

const nullableString = jsonSchema({ type: ["string", "null"] }) as Schema<string | null>;
const nullableNumber = jsonSchema({ type: ["number", "null"] }) as Schema<number | null>;
const note = { seq: number(), id: string(), sender: string(), text: string(), created_at: number() };
const fileSchema = object({ name: string(), base64: string() });
export const panelResult = object({ id: string() });
const row = { ...note, recipient: nullableString, latest: number(), members: array(string()).optional(),
  decision: string().optional(), readThrough: number().optional(), fileName: string().optional() };
export const changesInput = jsonSchema({
  type: "object",
  properties: { attention: { const: true }, source: { type: "string" }, after: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } },
  additionalProperties: false,
}) as Schema<{ source?: string; after?: number; attention?: true }>;
export const changesOutput = object({
  source: string(), head: number(), after: number().optional(), ids: array(string()).optional(), wake: array(string()).optional(),
});
export const listOutput = array(object(row));
export const threadOutput = object({
  thread: object({ ...row, file: fileSchema.optional(), replies: array(object(note)), nextAfter: nullableNumber }).optional(),
});
