// Decodes a base64 string to bytes using the runtime's global atob. Shared by the
// exec and process follow-stream NDJSON parsers, which carry base64 output chunks.
export function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Encodes a UTF-8 string as base64 using the runtime's global btoa. Used for the
// resumable upload's Upload-Metadata header values.
export function encodeBase64(value: string): string {
  return bytesToBase64(new TextEncoder().encode(value));
}

// Encodes bytes as base64, such as a screenshot handed to a model.
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
