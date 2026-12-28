export type Scope = "general" | "direct" | "channel" | "pending" | "unread";
type Filters = { search?: string; channel?: string; mention?: string };

export function listRequest(scope?: Scope, before?: number, { search, channel, mention }: Filters = {}) {
  return {
    limit: 25,
    ...(scope && { scope }), ...(before !== undefined && { before }),
    ...(search && { search }), ...(channel && { channel }), ...(mention && { mention }),
  };
}

export function threadRequest(id: string, after?: number, includeFile = false) {
  return { id, limit: 25, ...(after !== undefined && { after }), ...(includeFile && { includeFile }) };
}
