import express from "express";
import {
  getCommunityMeta,
  listWeeklyUpdates,
  createWeeklyUpdate,
  deleteWeeklyUpdate,
  listHelpRequests,
  createHelpRequest,
  resolveHelpRequest,
  reopenHelpRequest,
  deleteHelpRequest,
} from "./community.controller.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requirePaidMember } from "../../middleware/membership.middleware.js";

const router = express.Router();

const requireCommunityAccess = requirePaidMember("Become a Doer to join the community.", { gate: "GATE_COMMUNITY" });

router.use(authenticate);

router.delete("/weekly-updates/:id", deleteWeeklyUpdate);
router.delete("/help-requests/:id", deleteHelpRequest);
router.post("/help-requests/:id/resolve", resolveHelpRequest);
router.post("/help-requests/:id/reopen", reopenHelpRequest);

router.use(requireCommunityAccess);

router.get("/meta", getCommunityMeta);
router.get("/weekly-updates", listWeeklyUpdates);
router.post("/weekly-updates", createWeeklyUpdate);
router.get("/help-requests", listHelpRequests);
router.post("/help-requests", createHelpRequest);

export default router;
