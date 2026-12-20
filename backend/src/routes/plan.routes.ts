
import { Router } from "express";
import multer from "multer";
import { createPlan, deletePlan, listPlans, previewGuests } from "../services/plan.service";
import { commitRsvpUpdate, previewRsvpUpdate } from "../services/rsvp.service";
import { createRateLimiter } from "../middleware/rate-limit";

const router = Router();
const uploadLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  message: "Too many file upload requests. Please wait a minute.",
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    const extension = file.originalname.split(".").pop()?.toLowerCase();
    if (extension === "xlsx" || extension === "csv") {
      callback(null, true);
    } else {
      callback(new Error("Only .xlsx and .csv guest files are supported."));
    }
  },
});

router.get("/template", (_req, res) => {
  const csv = [
    "name,age,priority,rsvp_status,accessibility_required,warm_seat_requirement,group_id,separation_group,mobile_no",
    "Example Guest,35,MEDIUM,ACCEPTED,false,false,101,102,9876543210",
    "Grandmother Sharma,72,HIGH,ACCEPTED,true,true,101,102,9876543211",
    "Rohan Verma,40,MEDIUM,ACCEPTED,false,false,102,101,9876543212",
  ].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="guest_template.csv"');
  res.status(200).send(csv);
});

router.post("/preview-guests", uploadLimiter, upload.single("guest_file"), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({
        success: false,
        message: "A guest CSV or XLSX file is required in the guest_file field.",
      });
      return;
    }
    const result = await previewGuests(req.file);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

router.get("/", async (_req, res) => {
  try {
    const result = await listPlans();
    res.status(200).json(result);
  } catch (error) {
    console.error("List plans error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to retrieve seating plans.",
    });
  }
});

router.post("/", uploadLimiter, upload.single("guest_file"), async (req, res) => {
  try {
    const result = await createPlan(req.body, req.file);
    res.status(201).json(result);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unable to create seating plan.";

    const prismaCode =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code)
        : "";

    if (prismaCode === "P2002") {
      res.status(409).json({
        success: false,
        message: "That plan number already exists. Please use a unique plan number.",
      });
      return;
    }

    const clientError =
      message.includes("required") ||
      message.includes("must be") ||
      message.includes("Invalid") ||
      message.includes("capacity") ||
      message.includes("guest rows") ||
      message.includes("guest file") ||
      message.includes("validation failed");

    res.status(clientError ? 400 : 500).json({
      success: false,
      message,
    });
  }
});

router.post(
  "/:id/rsvp/preview",
  uploadLimiter,
  upload.single("guest_file"),
  async (req, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({
          success: false,
          message: "A guest CSV or XLSX file is required in the guest_file field.",
        });
        return;
      }
      const result = await previewRsvpUpdate(String(req.params.id), req.file);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/:id/rsvp/commit",
  uploadLimiter,
  upload.single("guest_file"),
  async (req, res, next) => {
    try {
      if (!req.file) {
        res.status(400).json({
          success: false,
          message: "A guest CSV or XLSX file is required in the guest_file field.",
        });
        return;
      }
      const result = await commitRsvpUpdate(String(req.params.id), req.file);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
);

router.delete("/:id", async (req, res, next) => {
  try {
    const result = await deletePlan(req.params.id);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

export default router;
