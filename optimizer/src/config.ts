import "dotenv/config";
export const cfg = {
  port: +(process.env.PORT || 3000),
  optimizerUrl: process.env.OPTIMIZER_BASE_URL || "http://localhost:8000",
  storageProvider: process.env.STORAGE_PROVIDER || "LOCAL",
  uploadDir: process.env.LOCAL_UPLOAD_DIR || "./uploads",
  notificationProvider: process.env.NOTIFICATION_PROVIDER || "MOCK",
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  maxUploadMb: +(process.env.MAX_UPLOAD_MB || 5),
  optimizerTimeoutMs: +(process.env.OPTIMIZER_TIMEOUT_MS || 240000),
};
