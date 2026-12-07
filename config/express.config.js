/**
 * @fileoverview Express application configuration and middleware setup.
 * @module config/express
 */

import express from "express";
import cors from "cors";
import helmet from "helmet";
import path from "path";
import { fileURLToPath } from "url";

// route imports
import adminRoutes from "../routes/admin.routes.js";
import appRoutes from "../routes/app.routes.js";
import { generalLimiter } from "../middleware/rateLimit.middleware.js";
import { loadChallengeShare } from "../src/Connect/share.controller.js";
import { escapeHtmlAttr } from "../utils/shareMeta.util.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {express.Application} */
const app = express();

// The API sits behind one reverse proxy, so req.ip is the proxy's address
// unless we say how many hops to trust. Rate limiting depends on this: without
// it every visitor shares a single IP and the first burst locks out everyone.
// 1 = trust exactly the nearest proxy, so a client cannot forge the header.
app.set("trust proxy", 1);

// Set up EJS as view engine
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "../views"));

/**
 * CORS configuration options.
 * @type {cors.CorsOptions}
 * @property {Function} origin - Dynamic origin validation function
 * @property {boolean} credentials - Allow credentials in requests
 * @property {number} optionsSuccessStatus - Success status for preflight requests
 */
const corsOptions = {
  /**
   * Validates request origin against allowed origins.
   * @param {string|undefined} origin - The request origin
   * @param {Function} callback - Callback to accept/reject the origin
   */
  origin: (origin, callback) => {
    // Deployed front-ends. From ALLOWED_ORIGINS if set, else these defaults.
    const configuredOrigins = process.env.ALLOWED_ORIGINS
      ? process.env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
      : [
          "https://mediumpurple-dotterel-484503.hostingersite.com",
          "https://motivata.in",
          "https://www.motivata.in",
          "https://lightslategrey-baboon-874891.hostingersite.com",
          "https://motivata.synquic.com",
        ];

    // Local dev ports (reference app 3000, user-web 3001, admin 5173). Added
    // only outside production so a bad NODE_ENV can never open prod to them.
    const devOrigins =
      process.env.NODE_ENV !== "production"
        ? ["http://localhost:3000", "http://localhost:3001", "http://localhost:5173"]
        : [];

    // Trailing slash is not part of a browser Origin, but the config list has
    // historically carried both forms — normalise so either matches.
    const allowSet = new Set(
      [...configuredOrigins, ...devOrigins].map((o) => o.replace(/\/$/, ""))
    );

    // No Origin header = same-origin, curl, or the mobile app (which sends none).
    // These are not browser cross-origin requests, so let them through.
    if (!origin || allowSet.has(origin.replace(/\/$/, ""))) {
      callback(null, true);
    } else {
      console.error(`[CORS] Blocked request from origin: ${origin}`);
      console.error(`[CORS] Allowed origins: ${[...allowSet].join(", ")}`);
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
  optionsSuccessStatus: 200,
};

// Request logging middleware
app.use((req, _res, next) => {
  console.log(
    `[REQ] ${new Date().toISOString()} | ${req.method} ${
      req.originalUrl
    } | Origin: ${req.headers.origin || "N/A"} | IP: ${
      req.ip || req.socket?.remoteAddress
    }`
  );
  next();
});

// Security headers.
// CSP is off on purpose: the deep-link pages below (/open/events, /open/post,
// /open/challenge) are HTML with inline <script>, and helmet's default policy
// would block them, breaking every app deep link. The rest of this app is JSON,
// which a CSP does nothing for.
// Resource policy is cross-origin because /api/assets is fetched from the web
// and admin front-ends, which live on different domains.
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

// Middleware
app.use(cors(corsOptions));

// Webhook endpoint needs raw body for signature verification
// Must come BEFORE express.json()
app.use("/api/web/razorpay/webhook", express.raw({ type: "application/json" }));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static assets — served under /api/assets/ so the reverse proxy forwards them to Node
app.use("/api/assets", express.static(path.join(__dirname, "../assets")));

// Flood guard across the whole API. Loose by design — the tight limits live on
// the endpoints that need them (login, public forms, coupon checks).
app.use("/api", generalLimiter);

// global routes
app.use("/api/web", adminRoutes); // only admin uses
app.use("/api/app", appRoutes); // non admin uses


// Basic route
app.get("/", (_req, res) => {
  res.json({ message: "Welcome to Motivata API" });
});

// Health check route
app.get("/health", (_req, res) => {
  res.json({ status: "OK", timestamp: new Date().toISOString() });
});

// Android App Links — Digital Asset Links verification file
// Required for deep links to open the Motivata app directly
app.get("/.well-known/assetlinks.json", (_req, res) => {
  res.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "com.synquic.motivata",
        sha256_cert_fingerprints: [
          "C2:C0:48:F4:2C:3E:E6:7F:EF:74:DC:26:25:C7:87:FF:F9:C7:51:9E:B7:B2:5E:F0:37:78:F5:0A:59:20:AC:56",
          "FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C"
        ],
      },
    },
  ]);
});

// Deep link redirect — opens the app via motivata:// scheme, falls back to Play Store
// Uses /open/ prefix to avoid conflicts with the admin panel on the same domain
app.get("/open/events/:eventId", (req, res) => {
  const { eventId } = req.params;
  const deepLink = `motivata://event/${eventId}`;
  const playStoreLink = "https://play.google.com/store/apps/details?id=com.synquic.motivata";
  res.send(`<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<title>Opening Motivata...</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>
  window.location.replace("${deepLink}");
  setTimeout(function(){ window.location.replace("${playStoreLink}"); }, 1500);
</script>
</head><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">
<h2>Opening Motivata...</h2>
<p>If the app doesn't open, <a href="${playStoreLink}" style="color:#fedd44">get it on Google Play</a></p>
</body></html>`);
});

// Deep link redirect for posts
app.get("/open/post/:postId", (req, res) => {
  const { postId } = req.params;
  const deepLink = `motivata://post/${postId}`;
  const playStoreLink = "https://play.google.com/store/apps/details?id=com.synquic.motivata";
  res.send(`<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<title>Opening Motivata...</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<script>
  window.location.replace("${deepLink}");
  setTimeout(function(){ window.location.replace("${playStoreLink}"); }, 1500);
</script>
</head><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">
<h2>Opening Motivata...</h2>
<p>If the app doesn't open, <a href="${playStoreLink}" style="color:#fedd44">get it on Google Play</a></p>
</body></html>`);
});

// Deep link redirect for challenges — opens the Motivata app on the Challenges list,
// falls back to Play Store / App Store if the app is not installed.
// Mounted under /api/ because the reverse proxy at motivata.synquic.com only forwards
// /api/* to this Node backend; everything else goes to the admin panel.
const challengeShareMetaTags = async (challengeId, ref) => {
  try {
    const share = await loadChallengeShare(challengeId, ref);
    if (!share) return "";
    const tags = [
      `<meta property="og:type" content="website">`,
      `<meta property="og:site_name" content="Motivata">`,
      `<meta property="og:title" content="${escapeHtmlAttr(share.title)}">`,
      `<meta property="og:description" content="${escapeHtmlAttr(share.description)}">`,
      `<meta name="twitter:title" content="${escapeHtmlAttr(share.title)}">`,
      `<meta name="twitter:description" content="${escapeHtmlAttr(share.description)}">`,
    ];
    if (share.imageUrl) {
      tags.push(
        `<meta property="og:image" content="${escapeHtmlAttr(share.imageUrl)}">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:image" content="${escapeHtmlAttr(share.imageUrl)}">`
      );
    }
    return tags.join("\n");
  } catch (error) {
    console.error("[SHARE] Challenge deep link meta error:", error.message);
    return "";
  }
};

const challengeDeepLinkHandler = async (req, res) => {
  const playStoreLink = "https://play.google.com/store/apps/details?id=com.synquic.motivata";
  const appStoreLink = process.env.APP_STORE_URL || playStoreLink;
  const challengeId = String(req.params.challengeId || "").replace(/[^a-fA-F0-9]/g, "");
  const ref = String(req.query.ref || "").replace(/[^a-fA-F0-9]/g, "");
  const appPath = ref
    ? `challenge/${challengeId}?ref=${ref}`
    : `challenge/${challengeId}`;
  const safeAppPath = JSON.stringify(appPath);
  // JSON-encoded so the value is safe to drop into inline JS regardless of contents.
  const safePlayStore = JSON.stringify(playStoreLink);
  const safeAppStore = JSON.stringify(appStoreLink);
  const metaTags = await challengeShareMetaTags(challengeId, ref);
  res.send(`<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<title>Opening Motivata...</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
${metaTags}
<script>
(function () {
  var ua = navigator.userAgent || "";
  var isAndroid = /Android/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/i.test(ua);
  var playStore = ${safePlayStore};
  var appStore = ${safeAppStore};
  var appPath = ${safeAppPath};

  if (isAndroid) {
    // intent:// opens the Motivata app on the Challenges list screen. The
    // challenge id stays in the backend URL for tracking, but the app URL
    // targets the list — mobile routes motivata://challenges to that screen.
    // browser_fallback_url sends the user to the Play Store automatically if
    // the app isn't installed.
    var intentUrl =
      "intent://" + appPath + "#Intent;scheme=motivata;package=com.synquic.motivata;" +
      "S.browser_fallback_url=" + encodeURIComponent(playStore) + ";end";
    window.location.replace(intentUrl);
    return;
  }

  if (isIOS) {
    // iOS doesn't support intent://. Try the custom scheme; if the app isn't
    // installed the page stays visible, so after 1.5s send them to the App Store.
    var clickedAt = Date.now();
    window.location.replace("motivata://" + appPath);
    setTimeout(function () {
      if (Date.now() - clickedAt < 2000) {
        window.location.replace(appStore);
      }
    }, 1500);
    return;
  }

  // Desktop / other: no app to open — send them to install it.
  window.location.replace(playStore);
})();
</script>
</head><body style="background:#111;color:#fff;font-family:sans-serif;text-align:center;padding-top:80px">
<h2>Opening Motivata...</h2>
<p>If the app doesn't open, <a href="${playStoreLink}" style="color:#fedd44">get it on Google Play</a></p>
</body></html>`);
};
app.get("/api/open/challenge/:challengeId", challengeDeepLinkHandler);
app.get("/open/challenge/:challengeId", challengeDeepLinkHandler);

// 404 handler — catches requests to undefined routes
app.use((_req, res) => {
  res.status(404).json({
    status: 404,
    message: "Route not found",
    error: "The requested endpoint does not exist",
    data: null,
  });
});

// Global error handler — must have 4 params (err, req, res, next)
// Catches errors thrown by body-parser (malformed JSON), multer, and any unhandled next(err) calls
// Without this, Express sends HTML error pages which the mobile app cannot parse as JSON
app.use((err, _req, res, _next) => {
  console.error("[GLOBAL ERROR]", err.message);

  // Body-parser / JSON parse errors
  if (err.type === "entity.parse.failed" || err.status === 400) {
    return res.status(400).json({
      status: 400,
      message: "Invalid JSON in request body",
      error: err.message,
      data: null,
    });
  }

  // Multer file upload errors
  if (err.code && err.code.startsWith("LIMIT_")) {
    return res.status(400).json({
      status: 400,
      message:
        err.code === "LIMIT_FILE_SIZE"
          ? "File size too large. Maximum size is 50MB."
          : "File upload error",
      error: err.message,
      data: null,
    });
  }

  // Generic fallback
  return res.status(err.status || 500).json({
    status: err.status || 500,
    message: err.message || "Internal server error",
    error: err.message || "An unexpected error occurred",
    data: null,
  });
});

export default app;
