import { GoogleGenAI } from "@google/genai";
import { PDFParse } from "pdf-parse";
import mongoose from "mongoose";
import Analysis from "../models/Analysis.js";

const analyzeResume = async (req, res) => {
  try {
    const { resumeText, jobDescription, resumeLabel, jobLabel } = req.body;
    let finalResumeText = resumeText?.trim() || "";
    const trimmedResumeLabel = resumeLabel?.trim() || "";
    const trimmedJobLabel = jobLabel?.trim() || "";
    const originalFileName = req.file?.originalname || "";

    const generatedResumeLabel =
      trimmedResumeLabel ||
      originalFileName ||
      finalResumeText?.split("\n").map((line) => line.trim()).find(Boolean) ||
      "Untitled Resume";

    const generatedJobLabel =
      trimmedJobLabel ||
      jobDescription
        ?.split("\n")
        .map((line) => line.trim())
        .find(Boolean) ||
      "No Job Label";
    const hasJobDescription = jobDescription && jobDescription.trim() !== "";

    if (req.file) {
      try {
        const parser = new PDFParse({
          data: req.file.buffer,
        });

        const parsedPdf = await parser.getText();
        finalResumeText = parsedPdf.text.trim();
      } catch (error) {
        console.error("PDF parse error:", error);

        return res.status(400).json({
          message: "Failed to parse uploaded PDF.",
        });
      }
    }

    if (!finalResumeText) {
      return res.status(400).json({
        message: "Resume text or PDF file is required.",
      });
    }

    const geminiApiKey =
      process.env.GEMINI_API_KEY;
    const geminiModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

    if (!geminiApiKey) {
      return res.status(500).json({
        message: "Gemini API key is missing in server environment variables.",
      });
    }

const prompt = `
You are a senior ATS (Applicant Tracking System) optimization expert and professional resume reviewer.

Your job is to analyze a resume and compare it against a job description (if provided), producing structured, high-quality, realistic ATS feedback.

Return ONLY valid JSON in this EXACT format:

{
  "overallScore": number,
  "atsMatchScore": number | null,
  "summary": "2-3 sentence professional evaluation",
  "strengths": ["point 1", "point 2", "point 3"],
  "weaknesses": ["point 1", "point 2", "point 3"],
  "matchedKeywords": ["keyword 1", "keyword 2", "keyword 3"],
  "missingKeywords": ["keyword 1", "keyword 2", "keyword 3"],
  "atsSuggestions": ["ATS-specific improvement 1", "ATS-specific improvement 2"],
  "suggestions": ["general improvement 1", "general improvement 2"]
}

CRITICAL RULES:

1. overallScore:
- Score from 1–10
- Based on structure, clarity, impact, projects, and professionalism

2. atsMatchScore:
- Score from 1–10
- Based ONLY on how well the resume matches the job description
- If NO job description → return null

3. matchedKeywords:
- Extract important technical keywords FROM THE JOB DESCRIPTION
- Include ONLY keywords that clearly appear in the resume
- Examples: "React", "Node.js", "MongoDB", "REST APIs"

4. missingKeywords:
- Extract important keywords from job description NOT found in resume
- Do NOT hallucinate keywords
- Only include realistic, meaningful terms

5. atsSuggestions:
- Must be SPECIFIC to ATS optimization
- Focus on:
  - missing keywords
  - formatting issues
  - keyword density
  - alignment with job description

6. suggestions:
- General resume improvements
- Focus on:
  - impact (metrics, numbers)
  - clarity
  - stronger bullet points
  - better structure

7. STRICT BEHAVIOR:
- If no job description:
  - atsMatchScore = null
  - matchedKeywords = []
  - missingKeywords = []
  - atsSuggestions = []
- DO NOT mix ATS suggestions into general suggestions
- DO NOT return explanations outside JSON

Resume:
${finalResumeText}

Job Description:
${hasJobDescription ? jobDescription.trim() : "Not provided"}
`;

    const ai = new GoogleGenAI({ apiKey: geminiApiKey });
    const interaction = await ai.interactions.create({
      model: geminiModel,
      system_instruction: "You are a professional resume analyzer.",
      input: prompt,
      generation_config: {
        temperature: 0.7,
      },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            overallScore: { type: "number" },
            atsMatchScore: { type: ["number", "null"] },
            summary: { type: "string" },
            strengths: { type: "array", items: { type: "string" } },
            weaknesses: { type: "array", items: { type: "string" } },
            matchedKeywords: { type: "array", items: { type: "string" } },
            missingKeywords: { type: "array", items: { type: "string" } },
            atsSuggestions: { type: "array", items: { type: "string" } },
            suggestions: { type: "array", items: { type: "string" } },
          },
          required: [
            "overallScore",
            "atsMatchScore",
            "summary",
            "strengths",
            "weaknesses",
            "matchedKeywords",
            "missingKeywords",
            "atsSuggestions",
            "suggestions",
          ],
        },
      },
    });

    const aiText = interaction.output_text?.trim();

    if (!aiText) {
      console.error("Gemini API returned no analysis text.");
      return res.status(502).json({
        message: "Gemini returned an empty analysis. Please try again.",
      });
    }

    let parsed;

    try {
      parsed = JSON.parse(aiText);
    } catch (parseError) {
      console.error("JSON parse error from Gemini response:", parseError);

      return res.status(500).json({
        message: "Failed to parse AI response.",
      });
    }
    parsed.matchedKeywords = parsed.matchedKeywords || [];
    parsed.missingKeywords = parsed.missingKeywords || [];
    parsed.atsSuggestions = parsed.atsSuggestions || [];
    parsed.suggestions = parsed.suggestions || [];

    const normalizeScore = (value, allowNull = false) => {
      if (allowNull && (value === null || value === undefined || value === "")) {
        return null;
      }

      const num = Number(value);

      if (Number.isNaN(num)) {
        return allowNull ? null : 0;
      }

      if (num > 10 && num <= 100) {
        return Math.round(num / 10);
      }

      return Math.max(0, Math.min(10, Math.round(num)));
    };

    parsed.overallScore = normalizeScore(parsed.overallScore);
    parsed.atsMatchScore = normalizeScore(parsed.atsMatchScore, true);



    return res.status(200).json({
      message: "Resume analyzed successfully.",
      analysis: parsed,
      resumeText: finalResumeText,
      jobDescription: jobDescription?.trim() || "",
      resumeLabel: generatedResumeLabel,
      jobLabel: generatedJobLabel,
      originalFileName,
    });

  } catch (error) {
    console.error("Gemini Error:", error);

    return res.status(500).json({
      message: "Error analyzing resume with Gemini.",
    });
  }
};
const getUserAnalyses = async (req, res) => {
  try {
    const analyses = await Analysis.find({ user: req.user.userId }).sort({
      createdAt: -1,
    });

    return res.status(200).json(analyses);
  } catch (error) {
    console.error("Fetch Analyses Error:", error);

    return res.status(500).json({
      message: "Failed to fetch analysis history.",
    });
  }
};

const deleteAnalysis = async (req, res) => {
  try {
    const analysis = await Analysis.findById(req.params.id);

    if (!analysis) {
      return res.status(404).json({
        message: "Analysis not found.",
      });
    }

    if (analysis.user.toString() !== req.user.userId) {
      return res.status(403).json({
        message: "Not authorized to delete this analysis.",
      });
    }

    await analysis.deleteOne();

    return res.status(200).json({
      message: "Analysis deleted successfully.",
    });
  } catch (error) {
    console.error("Delete Analysis Error:", error);

    return res.status(500).json({
      message: "Failed to delete analysis.",
    });
  }
};
const saveAnalysis = async (req, res) => {
  try {
    const {
      resumeText,
      jobDescription,
      analysisResult,
      resumeLabel,
      jobLabel,
      originalFileName,
    } = req.body;

    if (!resumeText || !analysisResult) {
      return res.status(400).json({
        message: "Missing required data to save analysis.",
      });
    }

    const savedAnalysis = await Analysis.create({
      user: req.user.userId,
      resumeText,
      jobDescription: jobDescription || "",
      analysisResult,
      resumeLabel: resumeLabel || "Untitled Resume",
      jobLabel: jobLabel || "No Job Label",
      originalFileName: originalFileName || "",
    });

    return res.status(201).json({
      message: "Analysis saved successfully.",
      savedAnalysisId: savedAnalysis._id,
    });
  } catch (error) {
    console.error("Save Analysis Error:", error);

    return res.status(500).json({
      message: "Failed to save analysis.",
    });
  }
};

const editableAnalysisFields = new Set([
  "resumeText",
  "jobDescription",
  "analysisResult",
  "resumeLabel",
  "jobLabel",
  "originalFileName",
]);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const validateAnalysisId = (id) => mongoose.isValidObjectId(id);

const replaceAnalysis = async (req, res) => {
  try {
    if (!validateAnalysisId(req.params.id)) {
      return res.status(400).json({
        message: "Invalid analysis ID.",
      });
    }

    if (!isObject(req.body)) {
      return res.status(400).json({
        message: "A JSON object is required.",
      });
    }

    if (Object.keys(req.body).some((field) => !editableAnalysisFields.has(field))) {
      return res.status(400).json({
        message: "Request contains unsupported analysis fields.",
      });
    }

    const {
      resumeText,
      jobDescription,
      analysisResult,
      resumeLabel,
      jobLabel,
      originalFileName,
    } = req.body;

    if (
      typeof resumeText !== "string" ||
      !resumeText.trim() ||
      !isObject(analysisResult)
    ) {
      return res.status(400).json({
        message: "Resume text and a valid analysis result are required.",
      });
    }

    const optionalTextFields = {
      jobDescription,
      resumeLabel,
      jobLabel,
      originalFileName,
    };

    if (
      Object.values(optionalTextFields).some(
        (value) => value !== undefined && typeof value !== "string"
      )
    ) {
      return res.status(400).json({
        message: "Optional analysis fields must be strings.",
      });
    }

    const analysis = await Analysis.findOneAndUpdate(
      { _id: req.params.id, user: req.user.userId },
      {
        $set: {
          resumeText,
          jobDescription: jobDescription ?? "",
          analysisResult,
          resumeLabel: resumeLabel ?? "",
          jobLabel: jobLabel ?? "",
          originalFileName: originalFileName ?? "",
        },
      },
      { new: true, runValidators: true }
    );

    if (!analysis) {
      return res.status(404).json({
        message: "Analysis not found.",
      });
    }

    return res.status(200).json({
      message: "Analysis replaced successfully.",
      analysis,
    });
  } catch (error) {
    console.error("Replace Analysis Error:", error);

    return res.status(500).json({
      message: "Failed to replace analysis.",
    });
  }
};

const updateAnalysis = async (req, res) => {
  try {
    if (!validateAnalysisId(req.params.id)) {
      return res.status(400).json({
        message: "Invalid analysis ID.",
      });
    }

    if (!isObject(req.body)) {
      return res.status(400).json({
        message: "A JSON object is required.",
      });
    }

    const fields = Object.keys(req.body);

    if (
      fields.length === 0 ||
      fields.some((field) => !editableAnalysisFields.has(field))
    ) {
      return res.status(400).json({
        message: "Provide at least one valid analysis field to update.",
      });
    }

    for (const [field, value] of Object.entries(req.body)) {
      if (field === "analysisResult") {
        if (!isObject(value)) {
          return res.status(400).json({
            message: "analysisResult must be a JSON object.",
          });
        }
      } else if (typeof value !== "string") {
        return res.status(400).json({
          message: `${field} must be a string.`,
        });
      } else if (field === "resumeText" && !value.trim()) {
        return res.status(400).json({
          message: "resumeText cannot be empty.",
        });
      }
    }

    const analysis = await Analysis.findOneAndUpdate(
      { _id: req.params.id, user: req.user.userId },
      { $set: req.body },
      { new: true, runValidators: true }
    );

    if (!analysis) {
      return res.status(404).json({
        message: "Analysis not found.",
      });
    }

    return res.status(200).json({
      message: "Analysis updated successfully.",
      analysis,
    });
  } catch (error) {
    console.error("Update Analysis Error:", error);

    return res.status(500).json({
      message: "Failed to update analysis.",
    });
  }
};

export {
  analyzeResume,
  getUserAnalyses,
  deleteAnalysis,
  saveAnalysis,
  replaceAnalysis,
  updateAnalysis,
};
