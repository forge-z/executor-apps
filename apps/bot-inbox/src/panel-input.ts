type Scope = "general" | "direct";

export function listRequest(scope?: Scope, before?: number) {
  return { limit: 25, ...(scope === undefined ? {} : { scope }), ...(before === undefined ? {} : { before }) };
}

export function threadRequest(id: string, after?: number) {
  return { id, limit: 25, ...(after === undefined ? {} : { after }) };
}
