import dotenv from "dotenv";
import mongoose from "mongoose";
import { pathToFileURL } from "url";
import MembershipPlan from "../schema/MembershipPlan.schema.js";
import UserMembership from "../schema/UserMembership.schema.js";
import { isLifetimePlan } from "../utils/membershipPeriod.util.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const findWrongLifetimeMemberships = async () => {
  const plans = await MembershipPlan.find({}).select("name durationInDays").lean();
  const lifetimePlans = new Map(plans.filter(isLifetimePlan).map((plan) => [String(plan._id), plan.name]));

  const rows = await UserMembership.find({
    membershipPlanId: { $in: [...lifetimePlans.keys()] },
    isDeleted: false,
    status: { $in: ["ACTIVE", "EXPIRED"] },
    paymentStatus: "SUCCESS",
    isLifetime: { $ne: true },
    endDate: { $gt: new Date(1000) },
  })
    .select("phone membershipPlanId purchaseMethod startDate endDate planSnapshot")
    .lean();

  return rows
    .filter((row) => !(Number(row.planSnapshot?.durationInDays) > 0))
    .map((row) => ({
      _id: row._id,
      phoneEnding: String(row.phone).slice(-4),
      plan: lifetimePlans.get(String(row.membershipPlanId)),
      source: row.purchaseMethod,
      daysGiven: Math.round((row.endDate - row.startDate) / DAY_MS),
      extended: ![0, 365].includes(Math.round((row.endDate - row.startDate) / DAY_MS)),
    }));
};

export const repairLifetimeMemberships = async (rows) => {
  const result = await UserMembership.updateMany(
    { _id: { $in: rows.map((row) => row._id) }, isLifetime: { $ne: true } },
    { $set: { isLifetime: true, endDate: null, status: "ACTIVE" } }
  );
  return result.modifiedCount;
};

const run = async () => {
  dotenv.config();
  const apply = process.argv.includes("--apply");
  await mongoose.connect(process.env.MONGODB_URL, { autoIndex: false });

  const target = `${mongoose.connection.host}/${mongoose.connection.name}`;
  const rows = await findWrongLifetimeMemberships();
  console.log(`Database: ${target}`);
  console.log(`Lifetime memberships saved with an end date: ${rows.length}`);
  console.table(rows.map(({ _id, ...row }) => ({ id: String(_id), ...row })));

  if (apply && rows.length > 0) {
    console.log(`Repaired: ${await repairLifetimeMemberships(rows)}`);
  } else {
    console.log("Nothing was changed. Run again with --apply to repair these rows.");
  }

  await mongoose.disconnect();
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    console.error("Failed:", error.message);
    process.exit(1);
  });
}
