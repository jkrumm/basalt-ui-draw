/**
 * The bytes of hosted mode, behind a port: the S3-compatible bucket, and a fake in memory for tests. The S3 adapter
 * holds the key prefix, so no caller can name an object outside it. Nothing here hands out a URL: every byte
 * reaches a browser through the API.
 */
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

export type StoredObject = {
  readonly key: string
  /** Epoch milliseconds of its write */
  readonly modifiedAt: number
}

export type ObjectStore = {
  put(key: string, bytes: Uint8Array): Promise<void>
  /** `null` when there is no such object */
  get(key: string): Promise<Uint8Array | null>
  /** Deleting a missing object is no error. */
  delete(key: string): Promise<void>
  list(prefix: string): Promise<StoredObject[]>
}

export type S3Options = {
  readonly endpoint: string
  readonly region: string
  readonly bucket: string
  readonly keyId: string
  readonly appKey: string
  /** Before every key, ending in `/` or empty */
  readonly prefix: string
  readonly limits?: S3Limits
}

/** Milliseconds one attempt of a request may take; the SDK tries a timed out one again. */
export type S3Limits = {
  readonly connectionMs: number
  readonly requestMs: number
  /** Without a byte either way */
  readonly socketMs: number
}

/** A save is up to 5 MB. */
const LIMITS: S3Limits = { connectionMs: 5_000, requestMs: 60_000, socketMs: 30_000 }

export function createS3ObjectStore(options: S3Options): ObjectStore {
  const { bucket: Bucket, prefix } = options
  const limits = options.limits ?? LIMITS
  const client = new S3Client({
    requestHandler: {
      connectionTimeout: limits.connectionMs,
      requestTimeout: limits.requestMs,
      socketTimeout: limits.socketMs,
      throwOnRequestTimeout: true,
    },
    endpoint: options.endpoint,
    region: options.region,
    forcePathStyle: true,
    credentials: { accessKeyId: options.keyId, secretAccessKey: options.appKey },
    // Backblaze B2 refuses the checksum headers the SDK sends by default.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  const Key = (key: string) => `${prefix}${key}`

  return {
    async put(key, bytes) {
      await client.send(new PutObjectCommand({ Bucket, Key: Key(key), Body: bytes }))
    },
    async get(key) {
      try {
        const answer = await client.send(new GetObjectCommand({ Bucket, Key: Key(key) }))
        if (answer.Body === undefined) throw new Error(`the object ${key} came without a body`)
        return await answer.Body.transformToByteArray()
      } catch (error) {
        if (error instanceof NoSuchKey) return null
        throw error
      }
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: Key(key) }))
    },
    async list(under) {
      const found: StoredObject[] = []
      let ContinuationToken: string | undefined
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket, Prefix: Key(under), ContinuationToken }),
        )
        for (const object of page.Contents ?? []) {
          if (object.Key === undefined) continue
          // Unknown age reads as new: the sweep deletes by age.
          const modifiedAt = object.LastModified?.getTime() ?? Number.MAX_SAFE_INTEGER
          found.push({ key: object.Key.slice(prefix.length), modifiedAt })
        }
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined
      } while (ContinuationToken !== undefined)
      return found
    },
  }
}

export type FakeObjectStore = ObjectStore & {
  /** The next `put` throws and stores nothing. */
  failNextPut(): void
}

export function createFakeObjectStore(clock: () => number = Date.now): FakeObjectStore {
  const objects = new Map<string, { bytes: Uint8Array; modifiedAt: number }>()
  let failing = false
  return {
    failNextPut() {
      failing = true
    },
    async put(key, bytes) {
      if (failing) {
        failing = false
        throw new Error('the put failed')
      }
      objects.set(key, { bytes: bytes.slice(), modifiedAt: clock() })
    },
    async get(key) {
      return objects.get(key)?.bytes.slice() ?? null
    },
    async delete(key) {
      objects.delete(key)
    },
    async list(prefix) {
      return Array.from(objects)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, { modifiedAt }]) => ({ key, modifiedAt }))
    },
  }
}
