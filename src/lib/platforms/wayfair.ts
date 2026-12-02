import type { WayfairMeta, WayfairSecret } from "../connections";

/**
 * Wayfair Supplier API: OAuth client-credentials token, then GraphQL.
 * Product creation goes through Wayfair's Product Addition API (productAddition.submit), which Wayfair enables per supplier
 * and whose inputs depend on the product class's questions. The connection is built and testable now; submitting
 * products is switched on once Wayfair enables product addition for the account and we can read its schema.
 */
export function wayfairBase(meta: WayfairMeta) {
  return meta.env === "production" ? "https://api.wayfair.com" : "https://sandbox.api.wayfair.com";
}

export async function wayfairToken(s: WayfairSecret, meta: WayfairMeta): Promise<string> {
  const res = await fetch("https://sso.auth.wayfair.com/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: s.clientId, client_secret: s.clientSecret, audience: `${wayfairBase(meta)}/` }),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!res.ok || !json.access_token) throw new Error(`Wayfair sign-in failed: ${json.error_description ?? res.status}`);
  return json.access_token;
}

/** Proves the keys work: gets a token and runs the smallest possible GraphQL query. */
export async function wayfairPing(s: WayfairSecret, meta: WayfairMeta) {
  const token = await wayfairToken(s, meta);
  const res = await fetch(`${wayfairBase(meta)}/v1/graphql`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ query: "{ __typename }" }),
  });
  if (!res.ok) throw new Error(`Wayfair GraphQL answered ${res.status}`);
  return `Connected to Wayfair ${meta.env === "production" ? "production" : "sandbox"}.`;
}
