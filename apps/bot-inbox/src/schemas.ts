import { array, jsonSchema, number, object, string, type Schema } from "apps";

const nullableString = jsonSchema({ type: ["string", "null"] }) as Schema<string | null>;
const nullableNumber = jsonSchema({ type: ["number", "null"] }) as Schema<number | null>;
const note = { seq: number(), id: string(), sender: string(), text: string(), created_at: number() };
const row = { ...note, recipient: nullableString };
export const listOutput = array(object(row));
export const threadOutput = object({
  thread: object({ ...row, replies: array(object(note)), nextAfter: nullableNumber }).optional(),
});
