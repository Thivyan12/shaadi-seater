import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

export type StorageProviderType = "LOCAL" | "S3";

export interface SaveFileInput {
  buffer: Buffer;
  originalFilename: string;
  contentType?: string;
  planId?: number;
  folder?: string;
}

export interface SavedFileResult {
  storageKey: string;
  storageProvider: StorageProviderType;
}

export interface FileStorageService {
  readonly provider: StorageProviderType;
  save(input: SaveFileInput): Promise<SavedFileResult>;
  read(storageKey: string): Promise<Buffer>;
  delete(storageKey: string): Promise<void>;
}

export function inferContentType(filename: string, fallback?: string): string {
  if (fallback && fallback !== "application/octet-stream") {
    return fallback;
  }
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".xlsx") {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (ext === ".csv") {
    return "text/csv; charset=utf-8";
  }
  return "application/octet-stream";
}

export function buildStorageKey(
  originalFilename: string,
  planId?: number,
  folder = "guest-data"
): string {
  const rawExt = path.extname(originalFilename).toLowerCase();
  const safeExt = /^\.[a-z0-9]{1,10}$/.test(rawExt) ? rawExt : "";
  const safeFolder = folder.replace(/[^a-z0-9/_-]/gi, "").replace(/^\/+|\/+$/g, "") || "guest-data";
  const prefix = planId !== undefined ? `plans/${planId}/${safeFolder}` : `plans/unassigned/${safeFolder}`;
  return `${prefix}/${randomUUID()}${safeExt}`;
}

export class LocalFileStorageService implements FileStorageService {
  public readonly provider: StorageProviderType = "LOCAL";
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(rootDir ?? path.join(process.cwd(), "uploads"));
  }

  private resolveSafePath(storageKey: string): string {
    const normalizedKey = storageKey.replace(/\\/g, "/").replace(/^uploads\//, "");
    const resolved = path.resolve(this.rootDir, normalizedKey);
    if (resolved !== this.rootDir && !resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new Error("Invalid local storage key.");
    }
    return resolved;
  }

  async save(input: SaveFileInput): Promise<SavedFileResult> {
    const storageKey = buildStorageKey(input.originalFilename, input.planId, input.folder);
    const fullPath = this.resolveSafePath(storageKey);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, input.buffer);
    return {
      storageKey,
      storageProvider: this.provider,
    };
  }

  async read(storageKey: string): Promise<Buffer> {
    const fullPath = this.resolveSafePath(storageKey);
    return readFile(fullPath);
  }

  async delete(storageKey: string): Promise<void> {
    const fullPath = this.resolveSafePath(storageKey);
    await unlink(fullPath).catch((err: NodeJS.ErrnoException) => {
      if (err?.code !== "ENOENT") {
        throw err;
      }
    });
  }
}

export interface S3StorageConfig {
  region: string;
  bucketName: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  client?: S3Client;
}

export class S3FileStorageService implements FileStorageService {
  public readonly provider: StorageProviderType = "S3";
  private readonly bucketName: string;
  private readonly client: S3Client;

  constructor(config?: Partial<S3StorageConfig>) {
    const region = (config?.region ?? process.env.AWS_REGION ?? "").trim();
    const bucketName = (config?.bucketName ?? process.env.AWS_S3_BUCKET_NAME ?? "").trim();
    const accessKeyId = (config?.accessKeyId ?? process.env.AWS_ACCESS_KEY_ID ?? "").trim();
    const secretAccessKey = (config?.secretAccessKey ?? process.env.AWS_SECRET_ACCESS_KEY ?? "").trim();

    if (!bucketName) {
      throw new Error("AWS_S3_BUCKET_NAME is required when using S3 file storage.");
    }
    if (!region && !config?.client) {
      throw new Error("AWS_REGION is required when using S3 file storage.");
    }

    this.bucketName = bucketName;
    this.client =
      config?.client ??
      new S3Client({
        region,
        ...(accessKeyId && secretAccessKey
          ? {
              credentials: {
                accessKeyId,
                secretAccessKey,
              },
            }
          : {}),
      });
  }

  async save(input: SaveFileInput): Promise<SavedFileResult> {
    const storageKey = buildStorageKey(input.originalFilename, input.planId, input.folder);
    const contentType = inferContentType(input.originalFilename, input.contentType);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: storageKey,
        Body: input.buffer,
        ContentType: contentType,
      })
    );

    return {
      storageKey,
      storageProvider: this.provider,
    };
  }

  async read(storageKey: string): Promise<Buffer> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: storageKey,
      })
    );

    if (!response.Body) {
      throw new Error(`S3 object "${storageKey}" returned an empty body.`);
    }

    if (typeof response.Body.transformToByteArray === "function") {
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    }

    const chunks: Buffer[] = [];
    for await (const chunk of response.Body as AsyncIterable<Uint8Array | Buffer | string>) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async delete(storageKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: storageKey,
      })
    );
  }
}

export function resolveConfiguredProvider(env: NodeJS.ProcessEnv = process.env): StorageProviderType {
  const explicit = (env.STORAGE_PROVIDER ?? "").trim().toUpperCase();
  if (explicit === "LOCAL") return "LOCAL";
  if (explicit === "S3") return "S3";
  return env.AWS_S3_BUCKET_NAME?.trim() ? "S3" : "LOCAL";
}

export function createFileStorageService(env: NodeJS.ProcessEnv = process.env): FileStorageService {
  const provider = resolveConfiguredProvider(env);
  if (provider === "S3") {
    return new S3FileStorageService({
      region: env.AWS_REGION,
      bucketName: env.AWS_S3_BUCKET_NAME,
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    });
  }
  return new LocalFileStorageService();
}

const providerCache = new Map<StorageProviderType, FileStorageService>();

export function getFileStorageService(provider?: StorageProviderType): FileStorageService {
  const target = provider ?? resolveConfiguredProvider();
  const cached = providerCache.get(target);
  if (cached) return cached;

  const instance =
    target === "S3" ? new S3FileStorageService() : new LocalFileStorageService();
  providerCache.set(target, instance);
  return instance;
}

export function clearStorageServiceCache(): void {
  providerCache.clear();
}
