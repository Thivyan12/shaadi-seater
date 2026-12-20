import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import {
  buildStorageKey,
  LocalFileStorageService,
  resolveConfiguredProvider,
  S3FileStorageService,
} from "../src/services/storage.service";

test("buildStorageKey produces private object keys under plans/<id>/guest-data/", () => {
  const key = buildStorageKey("wedding_guests.xlsx", 42, "guest-data");
  assert.match(key, /^plans\/42\/guest-data\/[0-9a-f-]{36}\.xlsx$/);
  assert.ok(!key.startsWith("http://") && !key.startsWith("https://"));
});

test("resolveConfiguredProvider defaults to S3 when AWS_S3_BUCKET_NAME is set and supports LOCAL override", () => {
  assert.equal(
    resolveConfiguredProvider({ AWS_S3_BUCKET_NAME: "my-bucket" } as NodeJS.ProcessEnv),
    "S3"
  );
  assert.equal(
    resolveConfiguredProvider({
      STORAGE_PROVIDER: "LOCAL",
      AWS_S3_BUCKET_NAME: "my-bucket",
    } as NodeJS.ProcessEnv),
    "LOCAL"
  );
  assert.equal(resolveConfiguredProvider({} as NodeJS.ProcessEnv), "LOCAL");
});

test("S3FileStorageService supports save(), read(), delete(), and private PutObject without public ACL", async () => {
  const store = new Map<string, { body: Buffer; contentType?: string }>();
  const sentCommands: unknown[] = [];

  const mockClient = {
    async send(cmd: unknown) {
      sentCommands.push(cmd);
      if (cmd instanceof PutObjectCommand) {
        const input = cmd.input;
        assert.equal(input.Bucket, "test-shaadi-bucket");
        assert.equal(input.ACL, undefined);
        store.set(String(input.Key), {
          body: Buffer.from(input.Body as Uint8Array),
          contentType: input.ContentType,
        });
        return {};
      }
      if (cmd instanceof GetObjectCommand) {
        const item = store.get(String(cmd.input.Key));
        if (!item) throw new Error("NoSuchKey");
        return {
          Body: {
            async transformToByteArray() {
              return new Uint8Array(item.body);
            },
          },
        };
      }
      if (cmd instanceof DeleteObjectCommand) {
        store.delete(String(cmd.input.Key));
        return {};
      }
      throw new Error("Unexpected command");
    },
  } as unknown as S3Client;

  const s3 = new S3FileStorageService({
    region: "ap-south-1",
    bucketName: "test-shaadi-bucket",
    client: mockClient,
  });

  assert.equal(s3.provider, "S3");

  const payload = Buffer.from("name,group_id\nArun,101\n", "utf-8");
  const saved = await s3.save({
    buffer: payload,
    originalFilename: "wedding_guests.xlsx",
    planId: 7,
    folder: "guest-data",
  });

  assert.equal(saved.storageProvider, "S3");
  assert.match(saved.storageKey, /^plans\/7\/guest-data\/[0-9a-f-]{36}\.xlsx$/);

  const readBack = await s3.read(saved.storageKey);
  assert.deepEqual(readBack, payload);

  await s3.delete(saved.storageKey);
  assert.equal(store.has(saved.storageKey), false);
  assert.equal(sentCommands.length, 3);
});

test("LocalFileStorageService supports save(), read(), delete() and blocks path traversal", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "shaadi-storage-test-"));
  try {
    const local = new LocalFileStorageService(tmpDir);
    assert.equal(local.provider, "LOCAL");

    const payload = Buffer.from("hello-local-workbook", "utf-8");
    const saved = await local.save({
      buffer: payload,
      originalFilename: "guests.csv",
      planId: 3,
      folder: "guest-data",
    });

    assert.equal(saved.storageProvider, "LOCAL");
    const readBack = await local.read(saved.storageKey);
    assert.deepEqual(readBack, payload);

    await local.delete(saved.storageKey);
    await assert.rejects(() => local.read(saved.storageKey));
    await assert.rejects(() => local.read("../../etc/passwd"), /Invalid local storage key/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});
