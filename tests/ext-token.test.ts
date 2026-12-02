import { describe, it, expect, beforeAll } from "vitest";
import { readExtToken, signExtToken } from "@/lib/secrets";

beforeAll(() => {
  process.env.APP_SECRET ??= "test-secret-test-secret";
});

describe("extension pairing code", () => {
  it("names the member and can't be forged", () => {
    const t = signExtToken("Sajid");
    expect(readExtToken(t)).toMatchObject({ member: "Sajid" });
    const [, payload, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ m: "Josh", iat: Date.now() })).toString("base64url");
    expect(readExtToken(`rkx1.${forged}.${sig}`)).toBeNull();
    expect(readExtToken(`rkx1.${payload}.x${sig.slice(1)}`)).toBeNull();
    expect(readExtToken("garbage")).toBeNull();
  });
});
