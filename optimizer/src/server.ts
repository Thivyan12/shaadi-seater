import express from "express"; import cors from "cors";
import { cfg } from "./config"; import routes from "./routes"; import { errorHandler } from "./errors";
const app = express();
app.use(cors({ origin: cfg.corsOrigin.split(",") })); app.use(express.json({ limit: "1mb" }));
app.get("/api/health", (_q, r) => r.json({ status: "ok" }));
app.use("/api", routes);
app.use((_q, r) => r.status(404).json({ success: false, message: "Route not found" }));
app.use(errorHandler);
app.listen(cfg.port, () => console.log(`API on http://localhost:${cfg.port} | optimizer ${cfg.optimizerUrl} | storage ${cfg.storageProvider} | notifications ${cfg.notificationProvider}`));
