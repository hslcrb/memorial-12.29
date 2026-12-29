// Only normalized reason codes and slot coordinates are sealed. No images,
// messages or contact details enter this envelope, even temporarily.
const encoder = new TextEncoder();
function hex(bytes: ArrayBuffer | Uint8Array) {
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
export function nonce() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}
export function validNonce(v: unknown): v is string {
  return typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
}
function bytes(s: string) {
  if (!/^(?:[a-f0-9]{2})+$/.test(s)) throw Error("Invalid envelope");
  return Uint8Array.from(s.match(/../g)!, (v) => parseInt(v, 16));
}
export async function digest(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
export async function authentic(token: string, secret?: string) {
  if (!secret || secret.length < 32 || !token || token.length > 512)
    return false;
  const [a, b] = await Promise.all([digest(token), digest(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return !diff;
}
async function key(secret: string, use: "encrypt" | "decrypt") {
  return crypto.subtle.importKey("raw", bytes(secret), "AES-GCM", false, [use]);
}

export async function seal(secret: string, id: string, payload: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(id) },
    await key(secret, "encrypt"),
    encoder.encode(JSON.stringify(payload)),
  );
  return hex(iv) + hex(ciphertext);
}
export async function unseal(secret: string, id: string, ciphertext: string) {
  const packed = bytes(ciphertext);
  const raw = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: packed.subarray(0, 12),
      additionalData: encoder.encode(id),
    },
    await key(secret, "decrypt"),
    packed.subarray(12),
  );
  return JSON.parse(new TextDecoder().decode(raw)) as {
    segment: number;
    slot: number;
    reason: string;
  };
}

// A separate, non-extractable subkey associates private reports with a
// location, without putting the coordinates or receipt in the lookup key.
export async function caseTag(secret: string, segment: number, slot: number) {
  const master = await crypto.subtle.importKey(
    "raw",
    bytes(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  const tag = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode("12-29"),
      info: encoder.encode("case-address-v1"),
    },
    master,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign("HMAC", tag, encoder.encode(segment + "/" + slot)),
  );
}
