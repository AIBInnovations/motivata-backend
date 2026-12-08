import express from "express";
import { listBrandsUser, listBrandCategoriesUser, getBrandUser } from "./brand.controller.js";
import { authenticate } from "../../middleware/auth.middleware.js";
import { requirePaidMember } from "../../middleware/membership.middleware.js";
import {
  validateParams,
  validateQuery,
  brandSchemas,
} from "../../middleware/validation.middleware.js";

const router = express.Router();

router.use(authenticate, requirePaidMember("Become a Doer to see the Members directory.", { gate: "GATE_MEMBERS" }));

router.get("/", validateQuery(brandSchemas.listUser), listBrandsUser);

router.get("/categories", listBrandCategoriesUser);

router.get("/:brandId", validateParams(brandSchemas.brandId), getBrandUser);

export default router;
