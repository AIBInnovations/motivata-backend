import dotenv from "dotenv";

dotenv.config();

// app imports
import app from "./config/express.config.js";
import connectDB from "./config/database.config.js";
import { runCashTicketAudit } from "./scripts/cashTicketAudit.js";
import seedFeatureAccess from "./seeds/featureAccessSeed.js";
import { cleanupDeletedUsers } from "./scripts/cleanupDeletedUsers.js";
import { startCalendlySyncJob } from "./services/calendlySync.service.js";
import { startChallengeReminderJobs } from "./services/challengeReminder.service.js";
import { startEngagementReminderJobs } from "./services/engagementReminder.service.js";
import { startPaymentRetryJob } from "./services/paymentRetry.service.js";

const PORT = process.env.PORT || 3000;

// Environment validation
const validateEnvironment = () => {
  // JWT_SECRET used to be listed here, but no code reads it — the signing keys
  // are JWT_ACCESS_SECRET and JWT_REFRESH_SECRET. Checking the wrong name is why
  // a missing signing key never failed the boot.
  const requiredEnvVars = [
    'MONGODB_URL',
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET'
  ];

  const missing = requiredEnvVars.filter(varName => !process.env[varName]);

  if (missing.length > 0) {
    console.error('> Missing required environment variables:');
    missing.forEach(varName => console.error(`  - ${varName}`));
    throw new Error('Missing required environment variables');
  }

  console.log('> Environment variables validated');
};

// Connect to database and start server
const startServer = async () => {
  try {
    // Validate environment before starting
    validateEnvironment();

    await connectDB();

    if (process.env.RUN_BACKGROUND_JOBS === "false") {
      console.log("> Background jobs disabled (RUN_BACKGROUND_JOBS=false): feature seed, cash audit, user cleanup, Calendly sync, challenge reminders, event and SOS reminders, paid order retry");
    } else {
      // Seed feature access data on startup (non-blocking)
      seedFeatureAccess().catch((err) => {
        console.error("> Feature access seed failed:", err.message);
      });

      // Run cash ticket audit on startup (non-blocking)
      runCashTicketAudit().catch((err) => {
        console.error("> Cash ticket audit failed:", err.message);
      });

      // Cleanup soft-deleted users past 30-day grace period (non-blocking)
      cleanupDeletedUsers().catch((err) => {
        console.error("> Deleted users cleanup failed:", err.message);
      });

      // Start Calendly sync job — polls every 5 min to update scheduled bookings
      startCalendlySyncJob();

      // Start challenge reminder cron — 12:00 PM & 6:00 PM daily (server local time)
      startChallengeReminderJobs();

      startEngagementReminderJobs();

      startPaymentRetryJob();
    }

    const server = app.listen(PORT, () => {
      console.log(`> Server is running on port ${PORT}`);
    });
    server.keepAliveTimeout = 65 * 1000;
    server.headersTimeout = 66 * 1000;
  } catch (error) {
    console.error("> Failed to start server:", error);
    process.exit(1);
  }
};

startServer();
