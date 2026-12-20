import { Router } from "express";
import multer from "multer";
import prisma from "../config/database";
import {
  addGuest,
  deleteGuest,
  getWorkspace,
  importGuestsToPlan,
  manualAssign,
  setAccessibility,
  setZones,
  swapAssignments,
  toggleAssignmentLock,
  updateGuest,
  updateVenueLayout,
} from "../services/workspace.service";
import { generateAssignments } from "../services/optimizer.service";
import { readPlanGuestFile } from "../services/plan.service";
import { validateWorkspace } from "../services/validation.service";
import { buildCsvExport, buildXlsxExport } from "../services/export.service";
import { createRateLimiter } from "../middleware/rate-limit";

const router = Router();
const expensiveLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  message: "Too many optimization or import requests. Please wait a minute.",
});
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const ext = file.originalname.split(".").pop()?.toLowerCase();
    if (ext === "xlsx" || ext === "csv") {
      callback(null, true);
    } else {
      callback(new Error("Only .xlsx and .csv guest files are supported."));
    }
  },
});
const handle = (fn: (req: any) => Promise<any>) => async (req: any, res: any, next: any) => {
  try { res.status(200).json(await fn(req)); } catch (error) { next(error); }
};

router.get("/:id", handle(req => getWorkspace(req.params.id)));
router.post("/:id/guests", async (req, res, next) => {
  try { res.status(201).json(await addGuest(req.params.id, req.body)); } catch (e) { next(e); }
});
router.patch("/:id/guests/:guestId", handle(req => updateGuest(req.params.id, req.params.guestId, req.body)));
router.delete("/:id/guests/:guestId", handle(req => deleteGuest(req.params.id, req.params.guestId)));
router.post("/:id/guests/import", expensiveLimiter, upload.single("guest_file"), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ success: false, message: "A guest CSV or XLSX file is required in guest_file." });
      return;
    }
    res.status(201).json(await importGuestsToPlan(String(req.params.id), req.file));
  } catch (e) { next(e); }
});
router.put("/:id/seat-zones", handle(req => setZones(req.params.id, req.body)));
router.put("/:id/seat-accessibility", handle(req => setAccessibility(req.params.id, req.body)));
router.put("/:id/venue", handle(req => updateVenueLayout(req.params.id, req.body)));
router.post("/:id/separation-rules", (_req, res) => {
  res.status(405).json({
    success: false,
    message:
      "Manual separation rule creation is disabled. Separation rules are imported from the guest Excel/CSV workbook.",
  });
});
router.delete("/:id/separation-rules/:ruleId", (_req, res) => {
  res.status(405).json({
    success: false,
    message:
      "Manual separation rule deletion is disabled. Update the guest Excel/CSV workbook to change separation rules.",
  });
});
router.post("/:id/manual-assignment", handle(req => manualAssign(req.params.id, req.body)));
router.post("/:id/swap-assignments", handle(req => swapAssignments(req.params.id, req.body)));
router.patch("/:id/assignments/:guestId/lock", handle(req => toggleAssignmentLock(req.params.id, req.params.guestId, req.body)));
router.post("/:id/validate", handle(req => validateWorkspace(req.params.id)));
router.post("/:id/optimize", expensiveLimiter, handle(req => generateAssignments(req.params.id, Number(req.body?.time_limit ?? 30))));
router.get("/:id/guest-file", async (req, res, next) => {
  try {
    const result = await readPlanGuestFile(String(req.params.id));
    res.setHeader("Content-Type", result.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.originalFilename.replace(/"/g, "")}"`
    );
    res.send(result.buffer);
  } catch (e) {
    next(e);
  }
});

router.get("/:id/files/:fileId", async (req, res, next) => {
  try {
    const result = await readPlanGuestFile(
      String(req.params.id),
      String(req.params.fileId)
    );
    res.setHeader("Content-Type", result.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.originalFilename.replace(/"/g, "")}"`
    );
    res.send(result.buffer);
  } catch (e) {
    next(e);
  }
});

router.get("/:id/export", async (req, res, next) => {
  try {
    const view = req.query.view === "table" ? "table" : "guest";
    const data = await getWorkspace(String(req.params.id));
    const csv = buildCsvExport(data, view);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="seating-plan-${req.params.id}-${view}.csv"`);
    res.send(csv);
  } catch (e) { next(e); }
});

router.get("/:id/export-xlsx", async (req, res, next) => {
  try {
    const data = await getWorkspace(String(req.params.id));
    const buffer = await buildXlsxExport(data);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="seating-plan-${req.params.id}.xlsx"`
    );
    res.send(buffer);
  } catch (e) { next(e); }
});

router.post("/:id/approve", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ success: false, message: "Invalid plan ID." });
    }
    const plan = await prisma.seatingPlan.findUnique({ where: { planId: id }, include: { assignments: true } });
    if (!plan) return res.status(404).json({ success: false, message: "Seating plan not found." });
    if (plan.status === "APPROVED") return res.status(409).json({ success: false, message: "Plan is already approved." });
    if (!plan.assignments.length) return res.status(409).json({ success: false, message: "Generate seating before approval." });

    const report = await validateWorkspace(String(id));
    if (!report.approval_ready) {
      const firstFail = report.checks.find(c => c.status === "FAIL" || (c.code === "ASSIGNMENT_COMPLETENESS" && c.status !== "PASS"));
      return res.status(409).json({
        success: false,
        message: firstFail ? firstFail.detail : "Plan failed final validation checks.",
      });
    }

    await prisma.seatingPlan.update({ where: { planId: id }, data: { status: "APPROVED" } });
    res.json({ success: true, status: "APPROVED" });
  } catch (e) { next(e); }
});
export default router;
