// The core typechecks with neither the DOM lib nor the Node types, so the one global it needs is named here.
const platform = globalThis as unknown as { btoa(binary: string): string }

/** `btoa` takes a string, and a whole image as arguments of one call overflows the stack. */
export function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  }
  return platform.btoa(binary)
}
