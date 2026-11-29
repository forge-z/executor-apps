import { array, boolean, jsonSchema, number, object, string, type Schema } from "apps";

export function choice<const T extends string>(values: readonly T[]): Schema<T> {
  return jsonSchema({ type: "string", enum: values }) as Schema<T>;
}

export const nullableString = jsonSchema({ type: ["string", "null"] }) as Schema<string | null>;
export const nullableNumber = jsonSchema({ type: ["number", "null"] }) as Schema<number | null>;
export const nullableBoolean = jsonSchema({ type: ["boolean", "null"] }) as Schema<boolean | null>;

export const capabilitiesSchema = object({
  javascript: boolean(),
  visualRendering: boolean(),
});

export const elementSchema = object({
  ref: string(),
  controlId: string().optional(),
  role: string(),
  name: string(),
  href: string().optional(),
  inputType: string().optional(),
  disabled: boolean().optional(),
  readonly: boolean().optional(),
  region: string().optional(),
});

export const snapshotSchema = object({
  status: choice(["ok"]),
  sessionId: string(),
  tabId: string(),
  revision: number(),
  url: string(),
  title: string(),
  capabilities: capabilitiesSchema,
  elements: array(elementSchema),
  truncated: boolean(),
  nextCursor: nullableString,
});


export const snapshotQueryOutputSchema = object({
  status: choice(["ok", "invalid_input", "invalid_session"]),
  sessionId: string().optional(),
  tabId: string().optional(),
  revision: number().optional(),
  url: string().optional(),
  title: string().optional(),
  capabilities: capabilitiesSchema.optional(),
  elements: array(elementSchema).optional(),
  truncated: boolean().optional(),
  nextCursor: nullableString.optional(),
});

export const navigationStatuses = [
  "ok", "invalid_input", "invalid_session", "stale_reference", "blocked_destination", "too_large",
  "timeout", "too_many_redirects", "network_error", "http_error", "javascript_required", "unsupported_action", "unknown_outcome",
] as const;

export const navigationOutputSchema = object({
  status: choice(navigationStatuses),
  detail: string().optional(),
  snapshot: snapshotSchema.optional(),
});

export const openOutputSchema = object({
  status: choice(navigationStatuses),
  detail: string().optional(),
  sessionId: string().optional(),
  tabId: string().optional(),
  url: string().optional(),
  title: string().optional(),
  revision: number().optional(),
  elementCount: number().optional(),
  httpStatus: number().optional(),
});

export const fillOutputSchema = object({
  status: choice(["ok", "invalid_input", "invalid_session", "stale_reference", "unsupported_action"]),
  detail: string().optional(),
  revision: number().optional(),
  state: array(object({
    ref: string(),
    controlId: string(),
    role: string(),
    name: string(),
    value: string(),
  })).optional(),
});

export const readOutputSchema = object({
  status: choice(["ok", "invalid_input", "invalid_session"]),
  mode: choice(["article", "markdown", "text"]).optional(),
  url: string().optional(),
  title: string().optional(),
  revision: number().optional(),
  content: string().optional(),
});

export const probeOutputSchema = object({
  outcome: choice(["ok", "invalid_input", "blocked_destination", "too_large", "timeout", "too_many_redirects", "network_error", "http_error", "unsupported_action", "unknown_outcome"]),
  performed: boolean(),
  status: nullableNumber,
  redirected: nullableBoolean,
  hasGetSetCookie: boolean(),
  setCookieCount: nullableNumber,
  headerNames: array(string()),
  bytes: nullableNumber,
  elapsedMs: nullableNumber,
});
