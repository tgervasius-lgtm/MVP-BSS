import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { cloudflarePreviewAccess } from "../../src/security/preview-access.js";

test("the public HTTPS origin accepts only the configured Access owner's signed app token", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const issuer = "https://test-tenant.cloudflareaccess.com";
  const audience = "a".repeat(64);
  const email = "owner@preview.example.test";
  const now = Math.floor(Date.now()/1000);
  const keys = [{ ...publicKey.export({ format: "jwk" }), kid: "owner-key" }];
  let fetches = 0;
  const allow = cloudflarePreviewAccess({
    BSS_PREVIEW_ACCESS_REQUIRED: "true", BSS_PREVIEW_ACCESS_ISSUER: issuer,
    BSS_PREVIEW_ACCESS_AUDIENCE: audience, BSS_PREVIEW_OWNER_EMAIL: email
  }, async (url) => {
    assert.equal(url, `${issuer}/cdn-cgi/access/certs`);
    fetches++;
    return Response.json({ keys });
  });
  assert.ok(allow);
  const token = (overrides: Record<string, unknown> = {}) => {
    const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "owner-key" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ iss: issuer, aud: [audience], type: "app", email, exp: now+300, ...overrides })).toString("base64url");
    const signingInput = `${header}.${body}`;
    return `${signingInput}.${sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url")}`;
  };
  assert.equal(await allow(undefined), false);
  assert.equal(await allow(token({ email: "other@preview.example.test" })), false);
  assert.equal(await allow(token({ exp: now-1 })), false);
  assert.equal(await allow(token({ aud: ["different-app"] })), false);
  assert.equal(await allow(token({ type: "org" })), false);
  assert.equal(await allow(token({ nbf: now+60 })), false);
  assert.equal(await allow(token()), true);
  const invalid = token().split(".");
  invalid[2] = "incorrect-signature";
  assert.equal(await allow(invalid.join(".")), false);
  assert.equal(fetches, 1);
  assert.throws(() => cloudflarePreviewAccess({ BSS_PREVIEW_ACCESS_REQUIRED: "true" }), /requires the owner email/);
});
