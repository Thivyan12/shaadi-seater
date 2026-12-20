import type { Request, Response, NextFunction } from "express";

interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
}

export function createRateLimiter(options: RateLimitOptions) {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const windowStart = now - options.windowMs;

    const recent = (hits.get(key) ?? []).filter((ts) => ts > windowStart);
    if (recent.length >= options.max) {
      res.status(429).json({
        success: false,
        message:
          options.message ??
          "Too many requests. Please wait a moment before trying again.",
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);

    // Periodic cleanup when map grows large
    if (hits.size > 5000) {
      for (const [k, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= windowStart)) {
          hits.delete(k);
        }
      }
    }

    next();
  };
}
