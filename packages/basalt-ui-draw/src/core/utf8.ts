// UTF-8 bytes of a string through the runtime's own TextEncoder (browsers, Bun, Node and workers all have
// one). Looked up on globalThis so the core typechecks without the DOM or Node types.

interface Encoder {
  encode(text: string): Uint8Array
}

const { TextEncoder: EncoderClass } = globalThis as unknown as { TextEncoder: new () => Encoder }
const encoder = new EncoderClass()

export function utf8(text: string): Uint8Array {
  return encoder.encode(text)
}
