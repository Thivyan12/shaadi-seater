import express from "express";
import cors from "cors";
import helmet from "helmet";

import prisma from "./config/database";
import planRoutes from "./routes/plan.routes";
import workspaceRoutes from "./routes/workspace.routes";
import { createRateLimiter } from "./middleware/rate-limit";

const app = express();

// --------------------------------------------------
// SECURITY AND CORS
// --------------------------------------------------

const defaultOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
];

const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
  : defaultOrigins;

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(Object.assign(new Error("Origin not allowed by CORS."), { status: 403 }));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

const generalLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 180,
});
app.use("/api", generalLimiter);

// --------------------------------------------------
// HEALTH CHECKS
// --------------------------------------------------

app.get("/api/health", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Shaadi Seating Solver API is running",
    service: "express-api",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/db-health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      success: true,
      message: "PostgreSQL connected successfully",
      database: "shaadi_seating_solver",
    });
  } catch {
    res.status(503).json({
      success: false,
      message: "Database is currently unavailable. Please check PostgreSQL.",
    });
  }
});

// --------------------------------------------------
// ROUTES
// --------------------------------------------------

app.use("/api/plans", planRoutes);
app.use("/api/workspace", workspaceRoutes);

// --------------------------------------------------
// 404 HANDLER
// --------------------------------------------------

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found",
  });
});

// --------------------------------------------------
// GLOBAL ERROR HANDLER
// --------------------------------------------------

app.use(
  (
    error: Error & { status?: number; code?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const prismaCode = error.code ? String(error.code) : "";

    if (prismaCode === "P1001" || prismaCode === "P1002" || prismaCode === "P1017") {
      res.status(503).json({
        success: false,
        message: "Database connection unavailable. Please try again shortly.",
      });
      return;
    }

    if (prismaCode === "P2002") {
      res.status(409).json({
        success: false,
        message: "A record with this unique identifier already exists.",
      });
      return;
    }

    if (prismaCode === "P2025") {
      res.status(404).json({
        success: false,
        message: "The requested record was not found.",
      });
      return;
    }

    const status = Number(error.status) || 500;
    const safeMessage =
      status === 500
        ? "An unexpected server error occurred. Please try again."
        : error.message || "Request failed.";

    if (status >= 500) {
      console.error("API Error:", error.message);
    }

    res.status(status).json({
      success: false,
      message: safeMessage,
    });
  }
);

export default app;
