const prefix = "enc:v1:";

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function bytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const decoded = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index++) decoded[index] = binary.charCodeAt(index);
  return decoded;
}

async function aesKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function isProtectedCredential(value: string | null | undefined): boolean {
  return Boolean(value?.startsWith(prefix));
}

export async function protectCredential(value: string, secret: string): Promise<string> {
  if (!secret.trim()) throw new Error("Credential encryption key is required.");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), new TextEncoder().encode(value));
  return `${prefix}${base64(iv)}:${base64(new Uint8Array(encrypted))}`;
}

export async function revealCredential(value: string | null | undefined, secret: string | undefined): Promise<string | undefined> {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  if (!isProtectedCredential(normalized)) return normalized;
  if (!secret?.trim()) return undefined;
  const [ivPart, encryptedPart] = normalized.slice(prefix.length).split(":", 2);
  if (!ivPart || !encryptedPart) return undefined;
  try {
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(ivPart) }, await aesKey(secret), bytes(encryptedPart));
    return new TextDecoder().decode(decrypted);
  } catch {
    return undefined;
  }
}
