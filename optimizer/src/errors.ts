import { NextFunction, Request, Response } from "express";
export class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, any> = {}) { super(message); }
}
export const wrap = (fn: (req: Request, res: Response) => Promise<any>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ success: false, message: err.message, ...err.extra });
  if (err?.code === "LIMIT_FILE_SIZE") return res.status(400).json({ success: false, message: "File too large" });
  if (err?.code === "P2025") return res.status(404).json({ success: false, message: "Resource not found" });
  if (err?.code === "P2002") return res.status(409).json({ success: false, message: "Duplicate value conflicts with an existing record" });
  console.error(err);
  res.status(500).json({ success: false, message: "Internal server error" });
}
