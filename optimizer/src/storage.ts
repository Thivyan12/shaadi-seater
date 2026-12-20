import fs from "fs"; import path from "path"; import crypto from "crypto"; import { Readable } from "stream";
import { cfg } from "./config";
export interface StorageService {
  save(planId: number, originalName: string, data: Buffer): Promise<{ storage_key: string; file_uuid: string }>;
  getReadStream(key: string): Readable; delete(key: string): Promise<void>; exists(key: string): Promise<boolean>;
}
const safeName = (n: string) => path.basename(n).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
class LocalStorageProvider implements StorageService {
  private root = path.resolve(cfg.uploadDir);
  private resolve(key: string) { // never build a path straight from user input
    const p = path.resolve(this.root, key);
    if (!p.startsWith(this.root + path.sep)) throw new Error("Invalid storage key");
    return p;
  }
  async save(planId: number, originalName: string, data: Buffer) {
    const file_uuid = crypto.randomUUID();
    const storage_key = `plans/${planId}/${file_uuid}_${safeName(originalName)}`; // relative to storage root
    const full = this.resolve(storage_key);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, data);
    return { storage_key, file_uuid };
  }
  getReadStream(key: string) { return fs.createReadStream(this.resolve(key)); }
  async delete(key: string) { await fs.promises.rm(this.resolve(key), { force: true }); }
  async exists(key: string) { return fs.existsSync(this.resolve(key)); }
}
export function createStorage(): StorageService {
  if (cfg.storageProvider === "LOCAL") return new LocalStorageProvider();
  throw new Error(`Storage provider ${cfg.storageProvider} not implemented (S3 comes in the AWS phase)`);
}
export const storage = createStorage();
