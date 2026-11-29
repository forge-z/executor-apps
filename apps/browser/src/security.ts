export type DestinationCheck = { ok: true; url: URL } | { ok: false; reason: "invalid_input" | "blocked_destination" };

function parseIpv4(host: string): number[] | undefined {
  if (!/^\d+(?:\.\d+){3}$/u.test(host)) return;
  const parts = host.split(".").map(part => Number(part));
  return parts.every(part => part >= 0 && part <= 255) ? parts : undefined;
}

function blockedIpv4(parts: readonly number[]): boolean {
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19));
}

function parseIpv6(input: string): number[] | undefined {
  let host = input.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.includes("%")) return [];
  const ipv4Tail = /(^|:)(\d+\.\d+\.\d+\.\d+)$/u.exec(host);
  if (ipv4Tail) {
    const ipv4 = parseIpv4(ipv4Tail[2]);
    if (!ipv4) return;
    const hex = [(ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]]
      .map(part => part.toString(16)).join(":");
    host = host.slice(0, host.length - ipv4Tail[2].length) + hex;
  }
  const sides = host.split("::");
  if (sides.length > 2) return;
  const parseSide = (side: string) => {
    if (side === "") return [];
    const parts = side.split(":");
    if (parts.some(part => !/^[0-9a-f]{1,4}$/u.test(part))) return;
    return parts.map(part => Number.parseInt(part, 16));
  };
  const left = parseSide(sides[0]);
  const right = sides.length === 2 ? parseSide(sides[1]) : [];
  if (!left || !right) return;
  const missing = 8 - left.length - right.length;
  if (sides.length === 1) return left.length === 8 ? left : undefined;
  if (missing < 1) return;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

function ipv4FromGroups(high: number, low: number): number[] {
  return [high >>> 8, high & 255, low >>> 8, low & 255];
}

function blockedIpv6(groups: readonly number[]): boolean {
  if (groups.every(group => group === 0)) return true;
  if (groups.slice(0, 7).every(group => group === 0) && groups[7] === 1) return true;
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  if ((groups[0] & 0xff00) === 0xff00) return true;
  if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff) {
    return blockedIpv4(ipv4FromGroups(groups[6], groups[7]));
  }
  if (groups.slice(0, 6).every(group => group === 0) && (groups[6] !== 0 || groups[7] > 1)) {
    return blockedIpv4(ipv4FromGroups(groups[6], groups[7]));
  }
  if (groups[0] === 0x2002) return blockedIpv4(ipv4FromGroups(groups[1], groups[2]));
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every(group => group === 0)) {
    return blockedIpv4(ipv4FromGroups(groups[6], groups[7]));
  }
  return false;
}

export function checkHttpDestination(value: string): DestinationCheck {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "invalid_input" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "invalid_input" };
  if (url.username || url.password) return { ok: false, reason: "invalid_input" };
  const host = url.hostname.toLowerCase().replace(/\.+$/u, "");
  const ipv6Literal = host.startsWith("[");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || (!ipv6Literal && !host.includes("."))) {
    return { ok: false, reason: "blocked_destination" };
  }
  const ipv4 = parseIpv4(host);
  if (ipv4 && blockedIpv4(ipv4)) return { ok: false, reason: "blocked_destination" };
  if (ipv6Literal) {
    const ipv6 = parseIpv6(host);
    if (!ipv6 || blockedIpv6(ipv6)) return { ok: false, reason: "blocked_destination" };
  }
  return { ok: true, url };
}

export function isPrivateAddressRefusal(error: unknown): boolean {
  if (error === null || typeof error !== "object") return false;
  const candidate = error as { _tag?: unknown; refusal?: unknown; message?: unknown };
  if (candidate._tag !== "NetworkRefused") return false;
  const refusal = candidate.refusal as { reason?: unknown } | undefined;
  return refusal?.reason === "private_address" || typeof candidate.message === "string" && candidate.message.includes("private");
}
