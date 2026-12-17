import express from "express";
import adminAuthRoutes from "../src/Auth/admin.auth.route.js";
import adminEventRoutes from "../src/Event/admin.event.route.js";
import adminCouponRoutes from "../src/Enrollment/admin.coupon.route.js";
import adminPaymentRoutes from "../src/Enrollment/admin.payment.route.js";
import adminEnrollmentRoutes from "../src/Enrollment/admin.enrollment.route.js";
import adminTicketRoutes from "../src/Enrollment/admin.ticket.route.js";
import ticketReshareRoutes from "../src/Enrollment/ticket.reshare.admin.route.js";
import adminVoucherRoutes from "../src/Enrollment/voucher.admin.route.js";
import adminSessionRoutes from "../src/Session/session.admin.route.js";
import adminCalendlyRoutes from "../src/Calendly/calendly.admin.route.js";
import adminSOSRoutes from "../src/Quiz/sos.admin.route.js";
import adminChallengeRoutes from "../src/Challenge/challenge.admin.route.js";
import adminPollRoutes from "../src/Poll/poll.admin.route.js";
import razorpayRoutes from "../src/razorpay/razorpay.route.js";
import cashRoutes from "../src/cash/cash.route.js";
import offlineCashRoutes from "../src/cash/offlineCash.admin.route.js";
import adminSettingsRoutes from "../src/Other/admin/settings.route.js";
import analyticsRoutes from "../src/Analytics/analytics.route.js";
import adminAssetRoutes from "../src/Asset/asset.admin.route.js";
import adminStoryRoutes from "../src/Story/story.admin.route.js";
import adminMembershipRoutes from "../src/Membership/admin.membership.route.js";
import membershipRequestRoutes from "../src/Membership/membership.request.route.js";
import doerRequestRoutes from "../src/Membership/doer.request.route.js";
import adminClubRoutes from "../src/Club/club.admin.route.js";
import seatArrangementAdminRoutes from "../src/SeatArrangement/seatArrangement.admin.route.js";
import adminServiceRoutes from "../src/Service/service.admin.route.js";
import featureAccessRoutes from "../src/FeatureAccess/featureAccess.route.js";
import featureRequestRoutes from "../src/FeatureRequest/featureRequest.route.js";
import featurePricingAdminRoutes from "../src/FeatureRequest/featurePricing.admin.route.js";
import motivataBlendRoutes from "../src/MotivataBlend/motivataBlend.route.js";
import roundTableRoutes from "../src/RoundTable/roundTable.route.js";
import motivataBlendAdminRoutes from "../src/MotivataBlend/motivataBlend.admin.route.js";
import roundTableAdminRoutes from "../src/RoundTable/roundTable.admin.route.js";
import eventRequestRoutes from "../src/EventRequest/eventRequest.route.js";
import eventRequestAdminRoutes from "../src/EventRequest/eventRequest.admin.route.js";
import adminConnectPostRoutes from "../src/Connect/post.admin.route.js";
import adminJobRoutes from "../src/Job/job.admin.route.js";
import adminRecommendationRoutes from "../src/Recommendation/recommendation.admin.route.js";
import adminCollegeRoutes from "../src/Referral/college.admin.route.js";
import referralCodeRoutes from "../src/Referral/referralCode.route.js";
import adminCommunityRoutes from "../src/Community/community.admin.route.js";
import adminBroadcastRoutes from "../src/Notification/broadcast.admin.route.js";
import adminOccupationRoutes from "../src/Occupation/occupation.admin.route.js";
import adminBrandRoutes from "../src/Brand/brand.admin.route.js";
import publicShareRoutes from "../src/Connect/share.public.route.js";
import { guardAdminPage } from "../middleware/adminPage.middleware.js";

const router = express.Router();

/**
 * Register all admin routes here
 * Base path: /api/web
 */

// Auth routes - /api/web/auth
router.use("/auth", adminAuthRoutes);

router.use("/share", publicShareRoutes);

router.use("/analytics", guardAdminPage(["dashboard"]));
router.use("/events", guardAdminPage(["events"], { readsOpen: true }));
router.use("/coupons", guardAdminPage(["coupons"]));
router.use("/vouchers", guardAdminPage(["vouchers"]));
router.use("/payments", guardAdminPage(["payments", "enrollments", "dashboard"]));
router.use("/enrollments", guardAdminPage(["enrollments"]));
router.use("/tickets", guardAdminPage(["scan-qr", "ticket-reshare", "enrollments"]));
router.use("/sessions", guardAdminPage(["sessions"]));
router.use("/calendly", guardAdminPage(["sessions"]));
router.use("/sos", guardAdminPage(["quizes", "sos-articles", "daily-sos", "qol-factors"]));
const CHALLENGE_PAGES = ["challenges", "daily-challenges", "challenge-rewards"];
const guardChallengePages = guardAdminPage(CHALLENGE_PAGES, { readsOpen: true });
const guardRewardRedeem = guardAdminPage([...CHALLENGE_PAGES, "scan-qr"]);
router.use("/challenges", (req, res, next) =>
  (req.path === "/rewards/redeem" ? guardRewardRedeem : guardChallengePages)(req, res, next)
);
router.use("/polls", guardAdminPage(["polls"]));
router.use("/cash", guardAdminPage(["cashtickets"]));
router.use("/offline-cash", guardAdminPage(["cashtickets"]));
router.use("/settings", guardAdminPage(["settings"]));
router.use("/stories", guardAdminPage(["stories"]));
router.use("/membership-requests", guardAdminPage(["membership-requests"]));
router.use("/doer-requests", guardAdminPage(["doer-requests"]));
router.use("/colleges", guardAdminPage(["colleges", "leaders", "referral-codes"], { readsOpen: true }));
router.use("/referral-codes", guardAdminPage(["referral-codes", "colleges", "leaders"]));
router.use("/feature-access", guardAdminPage(["feature-access"]));
router.use("/feature-requests", guardAdminPage(["feature-access"]));
router.use("/feature-pricing", guardAdminPage(["feature-access"]));
router.use("/motivata-blend/admin", guardAdminPage(["motivata-blend-requests", "motivata-blend-banner"]));
router.use("/round-table/admin", guardAdminPage(["round-table-requests"]));
router.use("/event-requests/admin", guardAdminPage(["event-requests"]));
router.use("/membership-plans", guardAdminPage(["memberships", "membership-requests", "doer-requests"], { readsOpen: true }));
router.use("/user-memberships", guardAdminPage(["memberships"]));
router.use("/clubs", guardAdminPage(["clubs-manage", "club-join-requests", "admin-club-posts"], { readsOpen: true }));
router.use("/jobs", guardAdminPage(["job-posts", "job-applications", "opportunity-filters"]));
router.use("/community", guardAdminPage(["community"]));
router.use("/push-notifications", guardAdminPage(["push-notifications"]));
router.use("/occupations", guardAdminPage(["occupations"], { readsOpen: true }));
router.use("/services", guardAdminPage(["services-manage", "service-orders", "service-requests", "user-subscriptions"], { readsOpen: true }));
router.use("/service-orders", guardAdminPage(["service-orders"]));
router.use("/service-requests", guardAdminPage(["service-requests"]));
router.use("/user-subscriptions", guardAdminPage(["user-subscriptions"]));

// Event routes - /api/web/events
router.use("/events", adminEventRoutes);

// Seat arrangement routes - /api/web/events/:eventId/seat-arrangement
router.use("/events", seatArrangementAdminRoutes);

// Coupon routes - /api/web/coupons
router.use("/coupons", adminCouponRoutes);

// Payment routes - /api/web/payments
router.use("/payments", adminPaymentRoutes);

// Enrollment routes - /api/web/enrollments
router.use("/enrollments", adminEnrollmentRoutes);

// Ticket routes - /api/web/tickets
router.use("/tickets", adminTicketRoutes);

// Ticket reshare routes - /api/web/tickets/reshare
router.use("/tickets/reshare", ticketReshareRoutes);

// Voucher routes - /api/web/vouchers
router.use("/vouchers", adminVoucherRoutes);

// Session routes - /api/web/sessions
router.use("/sessions", adminSessionRoutes);

// Calendly routes - /api/web/calendly
router.use("/calendly", adminCalendlyRoutes);

// SOS routes - /api/web/sos
router.use("/sos", adminSOSRoutes);

// Challenge routes - /api/web/challenges
router.use("/challenges", adminChallengeRoutes);

// Poll routes - /api/web/polls
router.use("/polls", adminPollRoutes);

// Recommendation routes - /api/web/recommendations
router.use("/recommendations", adminRecommendationRoutes);

// Razorpay routes - /api/web/razorpay
router.use("/razorpay", razorpayRoutes);

// Cash payment routes - /api/web/cash
router.use("/cash", cashRoutes);

// Offline cash routes - /api/web/offline-cash
router.use("/offline-cash", offlineCashRoutes);

// Settings routes - /api/web/settings
router.use("/settings", adminSettingsRoutes);

// Analytics routes - /api/web/analytics
router.use("/analytics", analyticsRoutes);

// Asset routes - /api/web/assets
router.use("/assets", adminAssetRoutes);

// Story routes - /api/web/stories
router.use("/stories", adminStoryRoutes);

// Membership Request routes - /api/web/membership-requests (public + admin)
// IMPORTANT: Must come BEFORE adminMembershipRoutes to avoid auth middleware
router.use("/membership-requests", membershipRequestRoutes);

// Doer Request routes - /api/web/doer-requests (public + admin)
// Same controller as membership-requests, pinned to the DOER queue.
// IMPORTANT: Must come BEFORE adminMembershipRoutes to avoid auth middleware
router.use("/doer-requests", doerRequestRoutes);

// College routes - /api/web/colleges (admin only)
router.use("/colleges", adminCollegeRoutes);

// Referral code routes - /api/web/referral-codes (public validate + admin CRUD)
// IMPORTANT: Must come BEFORE root-mounted routes to avoid auth middleware
router.use("/referral-codes", referralCodeRoutes);

// Feature Access routes - /api/web/feature-access (includes public check endpoint)
// IMPORTANT: Must come BEFORE root-mounted routes to avoid auth middleware
router.use("/feature-access", featureAccessRoutes);

// Feature Request routes - /api/web/feature-requests (public + admin)
// IMPORTANT: Must come BEFORE root-mounted routes to avoid auth middleware
router.use("/feature-requests", featureRequestRoutes);

// Feature Pricing routes - /api/web/feature-pricing (admin only)
router.use("/feature-pricing", featurePricingAdminRoutes);

// Motivata Blend routes - /api/web/motivata-blend (public)
// IMPORTANT: Public endpoint - no auth middleware
router.use("/motivata-blend", motivataBlendRoutes);

// Motivata Blend admin routes - /api/web/motivata-blend/admin (admin only)
router.use("/motivata-blend/admin", motivataBlendAdminRoutes);

// Round Table routes - /api/web/round-table (public)
// IMPORTANT: Public endpoint - no auth middleware
router.use("/round-table", roundTableRoutes);

// Round Table admin routes - /api/web/round-table/admin (admin only)
router.use("/round-table/admin", roundTableAdminRoutes);

// Event Request routes - /api/web/event-requests (public submit)
// IMPORTANT: Public endpoint - no auth middleware on the public route file
router.use("/event-requests", eventRequestRoutes);

// Event Request admin routes - /api/web/event-requests/admin (admin only)
router.use("/event-requests/admin", eventRequestAdminRoutes);

// Membership routes - /api/web/membership-plans and /api/web/user-memberships
router.use("/", adminMembershipRoutes);

// Club routes - /api/web/clubs
router.use("/clubs", adminClubRoutes);

// Connect/Explore post routes - /api/web/connect
router.use("/connect", adminConnectPostRoutes);

// Job routes - /api/web/jobs
router.use("/jobs", adminJobRoutes);

router.use("/community", adminCommunityRoutes);

router.use("/push-notifications", adminBroadcastRoutes);

router.use("/occupations", adminOccupationRoutes);

router.use("/brands", adminBrandRoutes);

// Service routes - /api/web/services, /api/web/service-orders, /api/web/service-requests, /api/web/user-subscriptions
router.use("/", adminServiceRoutes);

// Add more admin routes here as needed
// Example:
// router.use("/dashboard", adminDashboardRoutes);
// router.use("/reports", adminReportsRoutes);

// src/Account/deleteAccount

router.post("/account/delete-account", (req, res) => {
  // You said it should do nothing — just return 200
  res
    .status(200)
    .json({ success: true, message: "Account deletion request accepted." });
});

router.get("/delete-account", (req, res) => {
  const html = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Delete Account</title>
        <style>
          * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
            background: #ffffff;
            color: #191919;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
          }
          .container {
            width: 100%;
            max-width: 400px;
          }
          h1 {
            font-size: 28px;
            font-weight: 600;
            margin-bottom: 8px;
            letter-spacing: -0.5px;
          }
          .subtitle {
            color: #6b6b6b;
            font-size: 14px;
            margin-bottom: 32px;
          }
          form {
            display: flex;
            flex-direction: column;
            gap: 16px;
          }
          label {
            font-size: 14px;
            font-weight: 500;
            margin-bottom: 6px;
            display: block;
          }
          input[type="email"] {
            width: 100%;
            padding: 10px 12px;
            font-size: 14px;
            border: 1px solid #e0e0e0;
            border-radius: 4px;
            outline: none;
            transition: border-color 0.15s ease;
          }
          input[type="email"]:focus {
            border-color: #191919;
          }
          input[type="email"]::placeholder {
            color: #a0a0a0;
          }
          button {
            width: 100%;
            padding: 10px 16px;
            font-size: 14px;
            font-weight: 500;
            background: #191919;
            color: #ffffff;
            border: none;
            border-radius: 4px;
            cursor: pointer;
            transition: background 0.15s ease;
            margin-top: 8px;
          }
          button:hover {
            background: #333333;
          }
          .warning {
            font-size: 12px;
            color: #6b6b6b;
            margin-top: 16px;
            line-height: 1.5;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <h1>Delete Account</h1>
          <p class="subtitle">This action cannot be undone.</p>
          <form method="POST" action="/api/web/account/delete-account">
            <div>
              <label for="email">Email address</label>
              <input type="email" id="email" name="email" placeholder="you@example.com" required />
            </div>
            <button type="submit">Delete Account</button>
          </form>
          <p class="warning">By clicking "Delete Account", you confirm that you want to permanently delete your account and all associated data.</p>
        </div>
      </body>
    </html>
  `;
  res.send(html);
});

export default router;  