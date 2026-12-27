import express from "express";
import multer from "multer";
import {
  analyzeResume,
  getUserAnalyses,
  deleteAnalysis,
  saveAnalysis,
  replaceAnalysis,
  updateAnalysis,
} from "../controllers/analyzerController.js";
import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
});

router.get("/history", protect, getUserAnalyses);
router.delete("/:id", protect, deleteAnalysis);
router.post("/save", protect, saveAnalysis);
router.post("/", upload.single("resumeFile"), analyzeResume);
router.put("/:id", protect, replaceAnalysis);
router.patch("/:id", protect, updateAnalysis);

export default router;