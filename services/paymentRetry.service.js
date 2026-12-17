import cron from "node-cron";
import Payment from "../schema/Payment.schema.js";
import { fulfilPayment, FULFILMENT_LOCK_MS } from "../src/razorpay/razorpay.webhook.js";

const BATCH_SIZE = 20;
const PENDING_GRACE_MS = 2 * 60 * 1000;

let running = false;

export const runPaymentRetryPass = async () => {
  if (running) return 0;
  running = true;

  try {
    const now = Date.now();
    const due = await Payment.find({
      status: "SUCCESS",
      $or: [
        { "fulfilment.status": "FAILED", "fulfilment.nextAttemptAt": { $ne: null, $lte: new Date(now) } },
        { "fulfilment.status": "PENDING", updatedAt: { $lt: new Date(now - PENDING_GRACE_MS) } },
        { "fulfilment.status": "PROCESSING", "fulfilment.lockedAt": { $lt: new Date(now - FULFILMENT_LOCK_MS) } },
      ],
    })
      .select("_id orderId")
      .sort({ purchaseDateTime: 1 })
      .limit(BATCH_SIZE)
      .lean();

    let delivered = 0;
    for (const payment of due) {
      const result = await fulfilPayment(payment._id, { retryFailed: true });
      if (result?.done) {
        delivered += 1;
        console.log(`[PAYMENT-RETRY] Delivered order ${payment.orderId}`);
      }
    }
    return delivered;
  } catch (error) {
    console.error("[PAYMENT-RETRY] Pass failed:", error.message);
    return 0;
  } finally {
    running = false;
  }
};

export const startPaymentRetryJob = () => {
  cron.schedule("*/2 * * * *", runPaymentRetryPass);
  console.log("[PAYMENT-RETRY] Checking paid but undelivered orders every 2 min");
};
