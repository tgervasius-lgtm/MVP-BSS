import { createPublicKey, verify, type JsonWebKey, type KeyObject } from "node:crypto";

type JsonRecord = Record<string, unknown>;
export type PreviewAccess = (assertion: string | undefined) => Promise<boolean>;

function decode(part: string): JsonRecord {
  const parsed: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid Access JWT JSON");
  return parsed as JsonRecord;
}

export function cloudflarePreviewAccess(
  env: NodeJS.ProcessEnv,
  retrieve: typeof fetch = fetch
): PreviewAccess | undefined {
  if (env.BSS_PREVIEW_ACCESS_REQUIRED === undefined || env.BSS_PREVIEW_ACCESS_REQUIRED === "false") return undefined;
  const issuer = env.BSS_PREVIEW_ACCESS_ISSUER ?? "";
  const audience = env.BSS_PREVIEW_ACCESS_AUDIENCE ?? "";
  const ownerEmail = env.BSS_PREVIEW_OWNER_EMAIL?.trim().toLowerCase() ?? "";
  if (env.BSS_PREVIEW_ACCESS_REQUIRED !== "true" || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
      !/^[a-f0-9]{64}$/.test(audience) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
    throw new Error("Protected preview requires the owner email and the exact Cloudflare Access issuer and audience");
  }

  let expiresAt = 0;
  let loaded = Promise.resolve(new Map<string, KeyObject>());
  const keys = () => {
    if (Date.now() < expiresAt) return loaded;
    expiresAt = Date.now() + 300_000;
    loaded = (async () => {
      try {
        const response = await retrieve(`${issuer}/cdn-cgi/access/certs`, { redirect: "error", signal: AbortSignal.timeout(3500) });
        if (!response.ok) throw new Error("Cloudflare Access signing keys unavailable");
        const body = await response.json() as { keys?: (JsonWebKey & { kid?: string })[] };
        if (!Array.isArray(body.keys) || body.keys.length > 32) throw new Error("Invalid signing key set");
        return new Map(body.keys.filter(key => key.kty === "RSA" && typeof key.kid === "string")
          .map(key => [key.kid!, createPublicKey({ format: "jwk", key })]));
      } catch {
        expiresAt = Date.now() + 15_000;
        return new Map<string, KeyObject>();
      }
    })();
    return loaded;
  };

  return async (token) => {
    if (!token || token.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return false;
    try {
      const [headerPart, claimsPart, signature] = token.split(".") as [string, string, string];
      const header = decode(headerPart);
      const claims = decode(claimsPart);
      const now = Math.floor(Date.now() / 1000);
      if (header.alg !== "RS256" || typeof header.kid !== "string" ||
          claims.iss !== issuer || !Array.isArray(claims.aud) || !claims.aud.includes(audience) ||
          claims.type !== "app" || typeof claims.email !== "string" || claims.email.toLowerCase() !== ownerEmail ||
          !Number.isSafeInteger(claims.exp) || Number(claims.exp) <= now ||
          (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || Number(claims.nbf) > now))) return false;
      const key = (await keys()).get(header.kid);
      return !!key && verify("RSA-SHA256", Buffer.from(`${headerPart}.${claimsPart}`), key, Buffer.from(signature, "base64url"));
    } catch { return false; }
  };
}
