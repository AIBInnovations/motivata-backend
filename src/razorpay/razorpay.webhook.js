/**
 * @fileoverview Razorpay webhook handler
 * Processes Razorpay webhook events and updates payment records accordingly
 * @module webhooks/razorpay
 */

import { verifyWebhookSignature } from '../../utils/razorpay.util.js';
import Payment from '../../schema/Payment.schema.js';
import Coupon from '../../schema/Coupon.schema.js';
import Voucher from '../../schema/Voucher.Schema.js';
import User from '../../schema/User.schema.js';
import Event from '../../schema/Event.schema.js';
import EventEnrollment from '../../schema/EventEnrollment.schema.js';
import EventRequest from '../../schema/EventRequest.schema.js';
import Session from '../../schema/Session.schema.js';
import SessionBooking from '../../schema/SessionBooking.schema.js';
import MembershipPlan from '../../schema/MembershipPlan.schema.js';
import UserMembership from '../../schema/UserMembership.schema.js';
import MembershipRequest from '../../schema/MembershipRequest.schema.js';
import ReferralCode from '../../schema/ReferralCode.schema.js';
import Service from '../../schema/Service.schema.js';
import ServiceOrder from '../../schema/ServiceOrder.schema.js';
import UserServiceSubscription from '../../schema/UserServiceSubscription.schema.js';
import FeatureRequest from '../../schema/FeatureRequest.schema.js';
import UserFeatureAccess from '../../schema/UserFeatureAccess.schema.js';
import FeaturePricing from '../../schema/FeaturePricing.schema.js';
import bcrypt from 'bcryptjs';
import responseUtil from '../../utils/response.util.js';
import { sendBulkEmails } from '../../utils/email.util.js';
import {
  confirmSeatBooking,
  releaseSeatReservation,
  cancelSeatBooking,
} from '../SeatArrangement/seatArrangement.controller.js';
import {
  generateEnrollmentEmail,
  generateEnrollmentEmailText,
  generateTicketEmail,
  generateTicketEmailText
} from '../../utils/emailTemplate.util.js';
import {
  generateTicketQRCode,
  generateQRFilename,
  uploadQRCodeToCloudinary,
  generateVoucherQRCode,
  uploadVoucherQRCodeToCloudinary
} from '../../utils/qrcode.util.js';
import {
  generateTicketImage,
  generateTicketFilename,
  uploadTicketImageToCloudinary
} from '../../utils/ticketImage.util.js';
import { sendBulkTicketWhatsApp, sendBulkVoucherWhatsApp } from '../../utils/whatsapp.util.js';

/**
 * @typedef {Object} RazorpayWebhookPayload
 * @property {string} event - Event type (e.g., 'payment.captured', 'order.paid')
 * @property {Object} payload - Event payload containing entity details
 * @property {Object} [payload.payment] - Payment entity (for payment.* events)
 * @property {Object} [payload.payment.entity] - Payment entity details
 * @property {Object} [payload.order] - Order entity (for order.* events)
 * @property {Object} [payload.order.entity] - Order entity details
 * @property {Object} [payload.payment_link] - Payment link entity (for payment_link.* events)
 * @property {Object} [payload.payment_link.entity] - Payment link entity details
 * @property {Object} [payload.refund] - Refund entity (for refund.* events)
 * @property {Object} [payload.refund.entity] - Refund entity details
 */

/**
 * @typedef {Object} WebhookResponse
 * @property {number} status - HTTP status code (200)
 * @property {string} message - Success message
 * @property {null} error - Error object (null on success)
 * @property {Object} data - Response data (empty object)
 */

/**
 * Handle Razorpay webhook events
 * Verifies webhook signature and processes different event types
 * Logs all webhook activity for debugging and audit purposes
 *
 * @route POST /api/web/razorpay/webhook
 * @access Public (signature verified)
 *
 * @param {import('express').Request} req - Express request object
 * @param {Object} req.headers - Request headers
 * @param {string} req.headers['x-razorpay-signature'] - Razorpay webhook signature (required)
 * @param {RazorpayWebhookPayload} req.body - Webhook payload from Razorpay
 *
 * @param {import('express').Response} res - Express response object
 *
 * @returns {Promise<WebhookResponse>} JSON response confirming webhook processing
 *
 * @throws {401} Unauthorized - If webhook signature is invalid
 * @throws {500} Internal Server Error - If webhook processing fails
 *
 * @description
 * This endpoint handles the following Razorpay webhook events:
 * - payment.captured: Payment successfully captured, updates payment to SUCCESS
 * - payment.failed: Payment failed, marks payment as FAILED with reason
 * - order.paid: Order payment completed, updates payment to SUCCESS
 * - payment_link.paid: Payment link completed successfully
 * - payment_link.cancelled: User cancelled payment link
 * - payment_link.expired: Payment link expired without payment
 * - refund.created: Refund initiated
 * - refund.processed: Refund completed, updates payment to REFUNDED
 *
 * All events are logged with detailed information to console for debugging.
 * Automatically updates related entities (coupons, event seats) on success/refund.
 *
 * @example
 * // Webhook Configuration in Razorpay Dashboard
 * // URL: https://yourdomain.com/api/web/razorpay/webhook
 * // Secret: Your RAZORPAY_KEY_SECRET
 * // Events: All events or specific events as needed
 *
 * @example
 * // Incoming Webhook - payment.captured event
 * POST /api/web/razorpay/webhook
 * Headers: {
 *   "x-razorpay-signature": "abc123def456..."
 * }
 * Body: {
 *   "event": "payment.captured",
 *   "payload": {
 *     "payment": {
 *       "entity": {
 *         "id": "pay_MhYYYYYYYYYY",
 *         "order_id": "order_MhXXXXXXXXXX",
 *         "amount": 150000,
 *         "currency": "INR",
 *         "status": "captured",
 *         "method": "card",
 *         ...
 *       }
 *     }
 *   }
 * }
 *
 * // Response (200 OK)
 * {
 *   "status": 200,
 *   "message": "Webhook processed successfully",
 *   "error": null,
 *   "data": {}
 * }
 *
 * // Console Log Output:
 * // === Razorpay Webhook Received ===
 * // Timestamp: 2025-11-24T10:30:00.000Z
 * // Event: payment.captured
 * // Payload: { ... }
 * // Signature: abc123def456...
 * // ✓ Webhook signature verified
 * // Processing payment.captured event
 * // ✓ Payment updated: pay_MhYYYYYYYYYY for order: order_MhXXXXXXXXXX
 * // ✓ Event seats decremented for event: 507f1f77bcf86cd799439011
 * // === Webhook Processing Complete ===
 */
export const handleWebhook = async (req, res) => {
  try {
    console.log('=== Razorpay Webhook Received ===');
    console.log('Timestamp:', new Date().toISOString());
    console.log('Headers:', JSON.stringify(req.headers, null, 2));
    console.log('Body type:', req.body ? (Buffer.isBuffer(req.body) ? 'Buffer' : typeof req.body) : 'undefined');
    console.log('Body length:', req.body ? req.body.length : 0);

    const signature = req.headers['x-razorpay-signature'];

    if (!signature) {
      console.error('❌ No signature header found in request');
      return responseUtil.unauthorized(res, 'Missing signature');
    }

    // Get raw body (Buffer) for signature verification
    const rawBody = req.body;

    if (!rawBody) {
      console.error('❌ No body found in request');
      return responseUtil.badRequest(res, 'Missing body');
    }

    // Parse the body to JSON for processing
    const payload = JSON.parse(rawBody.toString());

    // Log incoming webhook
    console.log('Event:', payload.event);
    console.log('Payload:', JSON.stringify(payload, null, 2));
    console.log('Signature:', signature);

    // Verify webhook signature using raw body
    const isValid = verifyWebhookSignature(signature, rawBody);

    if (!isValid) {
      console.error('Invalid webhook signature');
      return responseUtil.unauthorized(res, 'Invalid signature');
    }

    console.log('✓ Webhook signature verified');

    // Handle different event types
    const { event, payload: eventPayload } = payload;

    console.log('[WEBHOOK] Processing event type:', event);

    switch (event) {
      case 'payment.captured':
        console.log('[WEBHOOK] Routing to handlePaymentCaptured');
        await handlePaymentCaptured(eventPayload.payment.entity);
        break;

      case 'payment.failed':
        console.log('[WEBHOOK] Routing to handlePaymentFailed');
        await handlePaymentFailed(eventPayload.payment.entity);
        break;

      case 'order.paid':
        console.log('[WEBHOOK] Routing to handleOrderPaid');
        await handleOrderPaid(eventPayload.order.entity);
        break;

      case 'payment_link.paid':
        console.log('[WEBHOOK] Routing to handlePaymentLinkPaid');
        await handlePaymentLinkPaid(eventPayload.payment_link.entity);
        break;

      case 'payment_link.cancelled':
        console.log('[WEBHOOK] Routing to handlePaymentLinkCancelled');
        await handlePaymentLinkCancelled(eventPayload.payment_link.entity);
        break;

      case 'payment_link.expired':
        console.log('[WEBHOOK] Routing to handlePaymentLinkExpired');
        await handlePaymentLinkExpired(eventPayload.payment_link.entity);
        break;

      case 'refund.created':
        console.log('[WEBHOOK] Routing to handleRefundCreated');
        await handleRefundCreated(eventPayload.refund.entity);
        break;

      case 'refund.processed':
        console.log('[WEBHOOK] Routing to handleRefundProcessed');
        await handleRefundProcessed(eventPayload.refund.entity);
        break;

      default:
        console.log('[WEBHOOK] Unhandled event type:', event);
    }

    console.log('[WEBHOOK] === Webhook Processing Complete ===');

    return responseUtil.success(res, 'Webhook processed successfully');
  } catch (error) {
    console.error('Webhook processing error:', error);
    return responseUtil.internalError(res, 'Failed to process webhook', error.message);
  }
};

/**
 * Handle payment.captured event
 * Updates payment record to SUCCESS status and updates related entities
 *
 * @param {Object} paymentEntity - Razorpay payment entity
 * @param {string} paymentEntity.id - Razorpay payment ID
 * @param {string} paymentEntity.order_id - Razorpay order ID
 * @param {number} paymentEntity.amount - Payment amount in paise
 * @param {string} paymentEntity.currency - Payment currency
 * @param {string} paymentEntity.status - Payment status
 *
 * @returns {Promise<void>}
 * @private
 */
const handlePaymentCaptured = async (paymentEntity) => {
  console.log('[PAYMENT-CAPTURED] ========== START ==========');
  console.log('[PAYMENT-CAPTURED] Payment entity:', JSON.stringify(paymentEntity, null, 2));

  const { id: paymentId, order_id: orderId } = paymentEntity;

  console.log('[PAYMENT-CAPTURED] Looking for payment with orderId:', orderId);

  const payment = await Payment.findOne({ orderId });

  if (!payment) {
    console.error('[PAYMENT-CAPTURED] FAILED: Payment not found for orderId:', orderId);
    return;
  }

  console.log('[PAYMENT-CAPTURED] Found payment:', {
    _id: payment._id,
    orderId: payment.orderId,
    type: payment.type,
    status: payment.status,
    metadata: payment.metadata ? Object.keys(payment.metadata) : 'none'
  });

  if (payment.status === 'SUCCESS') {
    console.log('[PAYMENT-CAPTURED] Payment already marked as successful, skipping');
    return;
  }

  // Update payment record
  payment.paymentId = paymentId;
  payment.status = 'SUCCESS';
  payment.purchaseDateTime = new Date();
  payment.metadata = {
    ...payment.metadata,
    razorpayPaymentEntity: paymentEntity
  };
  await payment.save();

  console.log('[PAYMENT-CAPTURED] Payment updated to SUCCESS');
  console.log('[PAYMENT-CAPTURED] Calling updateRelatedEntities...');

  // Update related entities
  await updateRelatedEntities(payment);

  console.log('[PAYMENT-CAPTURED] ========== END ==========');
};

/**
 * Handle payment.failed event
 * Updates payment record to FAILED status with error details
 *
 * @param {Object} paymentEntity - Razorpay payment entity
 * @param {string} paymentEntity.order_id - Razorpay order ID
 * @param {string} paymentEntity.error_code - Error code from Razorpay
 * @param {string} paymentEntity.error_description - Error description
 *
 * @returns {Promise<void>}
 * @private
 */
const handlePaymentFailed = async (paymentEntity) => {
  console.log('Processing payment.failed event');

  const { order_id: orderId, error_code, error_description } = paymentEntity;

  const payment = await Payment.findOne({ orderId });

  if (!payment) {
    console.error(`Payment not found for order: ${orderId}`);
    return;
  }

  payment.status = 'FAILED';
  payment.failureReason = `${error_code}: ${error_description}`;
  payment.metadata = {
    ...payment.metadata,
    razorpayPaymentEntity: paymentEntity
  };
  await payment.save();

  console.log(`✓ Payment marked as failed for order: ${orderId}`);

  // Release seat reservations if event has seat arrangement
  if (payment.eventId && payment.metadata?.selectedSeats) {
    try {
      const event = await Event.findById(payment.eventId).select('hasSeatArrangement');
      if (event?.hasSeatArrangement) {
        await releaseSeatReservation({ orderId: payment.orderId });
        console.log('[WEBHOOK] Seats released for failed payment:', payment.orderId);
      }
    } catch (seatError) {
      console.error('[WEBHOOK] Seat release error:', seatError.message);
    }
  }

  // Handle type-specific failure actions
  await handlePaymentFailureByType(payment);

  // Release voucher claim if voucher was used (for EVENT type)
  await releaseVoucherClaim(payment);
};

/**
 * Handle order.paid event
 * Updates payment record to SUCCESS status when order is marked as paid
 *
 * @param {Object} orderEntity - Razorpay order entity
 * @param {string} orderEntity.id - Razorpay order ID
 *
 * @returns {Promise<void>}
 * @private
 */
const handleOrderPaid = async (orderEntity) => {
  console.log('[ORDER-PAID] ========== START ==========');
  console.log('[ORDER-PAID] Order entity:', JSON.stringify(orderEntity, null, 2));

  const { id: orderId } = orderEntity;

  console.log('[ORDER-PAID] Looking for payment with orderId:', orderId);

  const payment = await Payment.findOne({ orderId });

  if (!payment) {
    console.error('[ORDER-PAID] FAILED: Payment not found for orderId:', orderId);
    return;
  }

  console.log('[ORDER-PAID] Found payment:', {
    _id: payment._id,
    orderId: payment.orderId,
    type: payment.type,
    status: payment.status,
    metadata: payment.metadata ? Object.keys(payment.metadata) : 'none'
  });

  if (payment.status === 'SUCCESS') {
    console.log('[ORDER-PAID] Payment already marked as successful, skipping');
    return;
  }

  payment.status = 'SUCCESS';
  payment.purchaseDateTime = new Date();
  payment.metadata = {
    ...payment.metadata,
    razorpayOrderEntity: orderEntity
  };
  await payment.save();

  console.log('[ORDER-PAID] Payment updated to SUCCESS');
  console.log('[ORDER-PAID] Calling updateRelatedEntities...');

  // Update related entities
  await updateRelatedEntities(payment);

  console.log('[ORDER-PAID] ========== END ==========');
};

/**
 * Handle payment_link.paid event
 * Updates payment record to SUCCESS status when payment link is completed
 *
 * @param {Object} paymentLinkEntity - Razorpay payment link entity
 * @param {string} paymentLinkEntity.reference_id - Reference ID (orderId)
 * @param {string} paymentLinkEntity.order_id - Razorpay order ID for the payment link
 *
 * @returns {Promise<void>}
 * @private
 */
const handlePaymentLinkPaid = async (paymentLinkEntity) => {
  console.log('[PAYMENT-LINK-PAID] ========== START ==========');
  console.log('[PAYMENT-LINK-PAID] Payment link entity:', JSON.stringify(paymentLinkEntity, null, 2));

  const { reference_id: orderId, order_id: razorpayOrderId } = paymentLinkEntity;

  console.log('[PAYMENT-LINK-PAID] Looking for payment with orderId:', orderId);
  console.log('[PAYMENT-LINK-PAID] Razorpay order ID:', razorpayOrderId);

  const payment = await Payment.findOne({ orderId });

  if (!payment) {
    console.error('[PAYMENT-LINK-PAID] FAILED: Payment not found for orderId:', orderId);
    // Try to find payment by reference_id in notes
    const paymentByNotes = await Payment.findOne({ 'metadata.razorpayPaymentLinkEntity.reference_id': orderId });
    if (paymentByNotes) {
      console.log('[PAYMENT-LINK-PAID] Found payment by notes lookup:', paymentByNotes.orderId);
    }
    return;
  }

  console.log('[PAYMENT-LINK-PAID] Found payment:', {
    _id: payment._id,
    orderId: payment.orderId,
    type: payment.type,
    status: payment.status,
    amount: payment.amount,
    metadata: payment.metadata ? Object.keys(payment.metadata) : 'none'
  });

  if (payment.status === 'SUCCESS') {
    console.log('[PAYMENT-LINK-PAID] Payment already marked as successful, skipping');
    return;
  }

  // Fetch the Razorpay order to get payment details
  try {
    const { razorpayInstance } = await import('../../utils/razorpay.util.js');
    const razorpayOrder = await razorpayInstance.orders.fetch(razorpayOrderId);

    console.log('✓ Fetched Razorpay order:', razorpayOrderId);

    // Get payment ID from order payments
    let paymentId = null;
    if (razorpayOrder.payments && razorpayOrder.payments.length > 0) {
      // Get the first (or latest) payment ID
      paymentId = razorpayOrder.payments[0].id;
      console.log('✓ Extracted payment ID:', paymentId);

      // Optionally fetch full payment details
      try {
        const paymentEntity = await razorpayInstance.payments.fetch(paymentId);
        payment.metadata = {
          ...payment.metadata,
          razorpayPaymentLinkEntity: paymentLinkEntity,
          razorpayPaymentEntity: paymentEntity
        };
        console.log('✓ Fetched and stored payment entity');
      } catch (paymentFetchError) {
        console.warn('Could not fetch payment entity:', paymentFetchError.message);
        payment.metadata = {
          ...payment.metadata,
          razorpayPaymentLinkEntity: paymentLinkEntity
        };
      }
    } else {
      console.warn('No payments found in order, storing payment link entity only');
      payment.metadata = {
        ...payment.metadata,
        razorpayPaymentLinkEntity: paymentLinkEntity
      };
    }

    payment.paymentId = paymentId;
  } catch (fetchError) {
    console.error('Error fetching Razorpay order details:', fetchError.message);
    // Continue with payment link entity only
    payment.metadata = {
      ...payment.metadata,
      razorpayPaymentLinkEntity: paymentLinkEntity
    };
  }

  payment.status = 'SUCCESS';
  payment.purchaseDateTime = new Date();
  await payment.save();

  console.log('[PAYMENT-LINK-PAID] Payment updated to SUCCESS');
  console.log('[PAYMENT-LINK-PAID] Calling updateRelatedEntities...');

  // Update related entities
  await updateRelatedEntities(payment);

  console.log('[PAYMENT-LINK-PAID] ========== END ==========');
};

/**
 * Handle payment_link.cancelled event
 * Updates payment record to FAILED status when user cancels payment link
 *
 * @param {Object} paymentLinkEntity - Razorpay payment link entity
 * @param {string} paymentLinkEntity.reference_id - Reference ID (orderId)
 *
 * @returns {Promise<void>}
 * @private
 */
const handlePaymentLinkCancelled = async (paymentLinkEntity) => {
  console.log('Processing payment_link.cancelled event');

  const { reference_id: orderId } = paymentLinkEntity;

  const payment = await Payment.findOne({ orderId });

  if (!payment) {
    console.error(`Payment not found for order: ${orderId}`);
    return;
  }

  payment.status = 'FAILED';
  payment.failureReason = 'Payment link cancelled by user';
  await payment.save();

  console.log(`✓ Payment link cancelled for order: ${orderId}`);

  // Release seat reservations if event has seat arrangement
  if (payment.eventId && payment.metadata?.selectedSeats) {
    try {
      const event = await Event.findById(payment.eventId).select('hasSeatArrangement');
      if (event?.hasSeatArrangement) {
        await releaseSeatReservation({ orderId: payment.orderId });
        console.log('[WEBHOOK] Seats released for cancelled payment link:', payment.orderId);
      }
    } catch (seatError) {
      console.error('[WEBHOOK] Seat release error:', seatError.message);
    }
  }

  // Handle type-specific failure actions
  await handlePaymentFailureByType(payment);

  // Release voucher claim if voucher was used (for EVENT type)
  await releaseVoucherClaim(payment);
};

/**
 * Handle payment_link.expired event
 * Updates payment record to FAILED status when payment link expires
 *
 * @param {Object} paymentLinkEntity - Razorpay payment link entity
 * @param {string} paymentLinkEntity.reference_id - Reference ID (orderId)
 *
 * @returns {Promise<void>}
 * @private
 */
const handlePaymentLinkExpired = async (paymentLinkEntity) => {
  console.log('Processing payment_link.expired event');

  const { reference_id: orderId } = paymentLinkEntity;

  const payment = await Payment.findOne({ orderId });

  if (!payment) {
    console.error(`Payment not found for order: ${orderId}`);
    return;
  }

  payment.status = 'FAILED';
  payment.failureReason = 'Payment link expired';
  await payment.save();

  console.log(`✓ Payment link expired for order: ${orderId}`);

  // Release seat reservations if event has seat arrangement
  if (payment.eventId && payment.metadata?.selectedSeats) {
    try {
      const event = await Event.findById(payment.eventId).select('hasSeatArrangement');
      if (event?.hasSeatArrangement) {
        await releaseSeatReservation({ orderId: payment.orderId });
        console.log('[WEBHOOK] Seats released for expired payment link:', payment.orderId);
      }
    } catch (seatError) {
      console.error('[WEBHOOK] Seat release error:', seatError.message);
    }
  }

  // Handle type-specific failure actions
  await handlePaymentFailureByType(payment);

  // Release voucher claim if voucher was used (for EVENT type)
  await releaseVoucherClaim(payment);
};

/**
 * Handle refund.created event
 * Records refund initiation in payment metadata
 *
 * @param {Object} refundEntity - Razorpay refund entity
 * @param {string} refundEntity.payment_id - Razorpay payment ID
 *
 * @returns {Promise<void>}
 * @private
 */
const handleRefundCreated = async (refundEntity) => {
  console.log('Processing refund.created event');

  const { payment_id: paymentId } = refundEntity;

  const payment = await Payment.findOne({ paymentId });

  if (!payment) {
    console.error(`Payment not found for paymentId: ${paymentId}`);
    return;
  }

  payment.metadata = {
    ...payment.metadata,
    refund: refundEntity
  };
  await payment.save();

  console.log(`✓ Refund created for payment: ${paymentId}`);
};

/**
 * Handle refund.processed event
 * Updates payment record to REFUNDED status and reverses related entity changes
 *
 * @param {Object} refundEntity - Razorpay refund entity
 * @param {string} refundEntity.payment_id - Razorpay payment ID
 *
 * @returns {Promise<void>}
 * @private
 */
const handleRefundProcessed = async (refundEntity) => {
  console.log('Processing refund.processed event');

  const { payment_id: paymentId } = refundEntity;

  const payment = await Payment.findOne({ paymentId });

  if (!payment) {
    console.error(`Payment not found for paymentId: ${paymentId}`);
    return;
  }

  payment.status = 'REFUNDED';
  payment.metadata = {
    ...payment.metadata,
    refund: refundEntity
  };
  await payment.save();

  console.log(`✓ Refund processed for payment: ${paymentId}`);

  // Reverse related entity updates
  await reverseRelatedEntities(payment);
};

/**
 * Find or create user by phone number
 * If user doesn't exist, creates a new user with the provided details
 * Email is optional - users can be created with just phone number
 *
 * @param {Object} userData - User data
 * @param {string} userData.name - User's name
 * @param {string} [userData.email] - User's email (optional)
 * @param {string} userData.phone - User's phone number
 *
 * @returns {Promise<Object>} User document
 * @private
 */
const findOrCreateUser = async (userData) => {
  const { name, email } = userData;

  // Normalize phone number - extract last 10 digits if country code is present
  let phone = userData.phone;
  if (phone && phone.length > 10) {
    phone = phone.slice(-10);
    console.log(`[USER-CREATION] Phone normalized from ${userData.phone} to ${phone}`);
  }

  console.log(`[USER-CREATION] Checking if user exists with phone: ${phone}`);

  // Try to find user by phone number
  let user = await User.findOne({ phone, isDeleted: false });

  if (user) {
    console.log(`[USER-CREATION] User found with phone ${phone}:`, {
      userId: user._id,
      name: user.name,
      email: user.email || '(no email)'
    });
    return user;
  }

  // User doesn't exist, create new user
  console.log(`[USER-CREATION] User not found with phone ${phone}, creating new user`);

  try {
    // Use phone number as password for new users (consistent with cash flow)
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(phone, salt);

    // Create user data - email is optional
    const newUserData = {
      name,
      phone,
      password: hashedPassword
    };

    // Only add email if provided and not empty
    if (email && email.trim()) {
      newUserData.email = email.trim().toLowerCase();
    }

    user = new User(newUserData);

    await user.save();

    console.log(`[USER-CREATION] New user created successfully:`, {
      userId: user._id,
      name: user.name,
      email: user.email || '(no email)',
      phone: user.phone
    });

    return user;
  } catch (error) {
    // Handle duplicate email or phone error
    if (error.code === 11000) {
      console.warn(`[USER-CREATION] Duplicate key error. Trying to find existing user by phone`);

      // Try to find by phone first (primary identifier)
      user = await User.findOne({ phone, isDeleted: false });

      if (!user && email) {
        // If not found by phone and email provided, try by email
        user = await User.findOne({ email, isDeleted: false });
      }

      if (user) {
        console.log(`[USER-CREATION] Found existing user:`, {
          userId: user._id,
          name: user.name,
          email: user.email || '(no email)',
          phone: user.phone
        });
        return user;
      }
    }

    // If still failed, throw error
    console.error(`[USER-CREATION] Failed to create/find user:`, error);
    throw error;
  }
};

/**
 * Create event enrollment and update event ticket counts
 * Creates an enrollment record for the buyer with all tickets (buyer + others)
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<Object>} Object containing enrollment, users, and event data
 * @private
 */
const createEventEnrollment = async (payment) => {
  try {
    console.log('[ENROLLMENT] Starting enrollment creation for payment:', payment.orderId);

    // Extract buyer and others from metadata
    const { buyer, others = [], priceTierId, tierName, totalTickets = 1 } = payment.metadata;

    if (!buyer) {
      console.error('[ENROLLMENT] No buyer information found in payment metadata');
      return;
    }

    console.log('[ENROLLMENT] Buyer details:', {
      name: buyer.name,
      email: buyer.email,
      phone: buyer.phone
    });

    if (others.length > 0) {
      console.log(`[ENROLLMENT] Found ${others.length} additional ticket holder(s)`);
    }

    // Create/get buyer user
    const buyerUser = await findOrCreateUser(buyer);

    // Create/get users for all other ticket holders
    const otherUsers = [];
    for (const other of others) {
      console.log('[ENROLLMENT] Processing additional ticket holder:', {
        name: other.name,
        email: other.email,
        phone: other.phone
      });
      const otherUser = await findOrCreateUser(other);
      otherUsers.push({ user: otherUser, details: other });
    }

    // Helper to normalize phone numbers (extract last 10 digits)
    const normalizePhone = (phone) => {
      if (phone && phone.length > 10) {
        return phone.slice(-10);
      }
      return phone;
    };

    // Collect all new phone numbers
    const newPhones = [];
    const normalizedBuyerPhone = normalizePhone(buyer.phone);
    newPhones.push(normalizedBuyerPhone);

    for (const other of others) {
      const normalizedOtherPhone = normalizePhone(other.phone);
      newPhones.push(normalizedOtherPhone);
    }

    // Check if enrollment already exists for this user and event
    const existingEnrollment = await EventEnrollment.findOne({
      userId: buyerUser._id,
      eventId: payment.eventId
    });

    if (existingEnrollment) {
      console.log('[ENROLLMENT] Enrollment already exists - checking for duplicate phones');

      // Check if any new phone already exists in tickets
      const existingTickets = existingEnrollment.tickets;
      const duplicatePhones = [];

      for (const phone of newPhones) {
        if (existingTickets.has(phone)) {
          duplicatePhones.push(phone);
        }
      }

      if (duplicatePhones.length > 0) {
        console.error('[ENROLLMENT] Duplicate phone numbers found:', duplicatePhones);
        throw new Error(`Phone number(s) already have tickets: ${duplicatePhones.join(', ')}`);
      }

      console.log('[ENROLLMENT] No duplicate phones - adding new tickets to existing enrollment');

      // Calculate new ticket price from current payment
      const newTicketPrice = payment.finalAmount / totalTickets;
      const newTicketCount = totalTickets;

      // Add buyer's ticket
      existingTickets.set(normalizedBuyerPhone, {
        status: 'ACTIVE',
        cancelledAt: null,
        cancellationReason: null,
        isTicketScanned: false,
        ticketScannedAt: null,
        ticketScannedBy: null
      });

      // Add other tickets
      for (const other of others) {
        const normalizedOtherPhone = normalizePhone(other.phone);
        existingTickets.set(normalizedOtherPhone, {
          status: 'ACTIVE',
          cancelledAt: null,
          cancellationReason: null,
          isTicketScanned: false,
          ticketScannedAt: null,
          ticketScannedBy: null
        });
      }

      // Calculate weighted average ticket price
      const oldTotalCost = existingEnrollment.ticketPrice * existingEnrollment.ticketCount;
      const newTotalCost = newTicketPrice * newTicketCount;
      const combinedTicketCount = existingEnrollment.ticketCount + newTicketCount;
      const averageTicketPrice = (oldTotalCost + newTotalCost) / combinedTicketCount;

      // Update enrollment
      existingEnrollment.tickets = existingTickets;
      existingEnrollment.ticketCount = combinedTicketCount;
      existingEnrollment.ticketPrice = averageTicketPrice;

      await existingEnrollment.save();

      console.log('[ENROLLMENT] Updated existing enrollment:', {
        enrollmentId: existingEnrollment._id,
        oldTicketCount: existingEnrollment.ticketCount - newTicketCount,
        newTicketCount: newTicketCount,
        totalTicketCount: existingEnrollment.ticketCount,
        newTicketPrice: newTicketPrice,
        averageTicketPrice: averageTicketPrice,
        newPhones: newPhones
      });

      // Fetch event and update ticket counts
      let event = null;
      if (payment.eventId) {
        event = await Event.findById(payment.eventId);

        // Confirm seat booking and assign seats for new tickets (if event has seat arrangement)
        if (event?.hasSeatArrangement) {
          console.log('[ENROLLMENT:SEAT] Existing enrollment - processing seats', {
            eventId: event._id,
            orderId: payment.orderId,
            enrollmentId: existingEnrollment._id,
            isExistingEnrollment: true
          });

          try {
            console.log('[ENROLLMENT:SEAT] Existing enrollment - calling confirmSeatBooking', {
              orderId: payment.orderId,
              enrollmentId: existingEnrollment._id
            });

            const confirmStart = Date.now();
            await confirmSeatBooking({
              orderId: payment.orderId,
              enrollmentId: existingEnrollment._id,
            });
            const confirmDuration = Date.now() - confirmStart;

            console.log('[ENROLLMENT:SEAT] Existing enrollment - confirmSeatBooking completed', {
              orderId: payment.orderId,
              durationMs: confirmDuration
            });

            // Assign seats to new tickets
            const { selectedSeats } = payment.metadata || {};
            console.log('[ENROLLMENT:SEAT] Existing enrollment - assigning seats', {
              enrollmentId: existingEnrollment._id,
              selectedSeatsFromMetadata: selectedSeats
            });

            if (selectedSeats && selectedSeats.length > 0) {
              const assignmentResults = [];

              for (const { phone, seatLabel } of selectedSeats) {
                const normalizedPhone = normalizePhone(phone);
                const ticketData = existingEnrollment.tickets.get(normalizedPhone);

                if (ticketData) {
                  existingEnrollment.tickets.set(normalizedPhone, {
                    ...ticketData,
                    assignedSeat: seatLabel,
                  });
                  assignmentResults.push({
                    phone: normalizedPhone,
                    seatLabel,
                    status: 'assigned'
                  });
                } else {
                  assignmentResults.push({
                    phone: normalizedPhone,
                    seatLabel,
                    status: 'ticket_not_found'
                  });
                }
              }

              await existingEnrollment.save();

              console.log('[ENROLLMENT:SEAT] Existing enrollment - seat assignment completed', {
                enrollmentId: existingEnrollment._id,
                totalSeats: selectedSeats.length,
                assignmentResults
              });
            }
          } catch (seatError) {
            console.error('[ENROLLMENT:SEAT] Existing enrollment - FAILED', {
              orderId: payment.orderId,
              enrollmentId: existingEnrollment._id,
              error: seatError.message,
              stack: seatError.stack
            });
          }
        }
        if (event) {
          event.ticketsSold = (event.ticketsSold || 0) + newTicketCount;

          // Decrement availableSeats if it exists
          if (event.availableSeats != null && event.availableSeats > 0) {
            event.availableSeats = Math.max(0, event.availableSeats - newTicketCount);
          }

          await event.save();

          console.log('[ENROLLMENT] Event ticket counts updated:', {
            eventId: event._id,
            ticketsSold: event.ticketsSold,
            availableSeats: event.availableSeats,
            addedTickets: newTicketCount
          });
        }
      }

      // Return updated enrollment data for email sending
      return {
        enrollment: existingEnrollment,
        buyerUser,
        otherUsers,
        event
      };
    }

    // Calculate price per ticket
    const ticketPrice = payment.finalAmount / totalTickets;

    // Create tickets Map with normalized phone numbers as keys
    // This ensures consistency with User.phone (which is also normalized)
    const ticketsMap = new Map();

    // Add buyer's ticket (using normalized phone - already declared above)
    ticketsMap.set(normalizedBuyerPhone, {
      status: 'ACTIVE',
      cancelledAt: null,
      cancellationReason: null,
      isTicketScanned: false,
      ticketScannedAt: null,
      ticketScannedBy: null
    });

    // Add other tickets (using normalized phones)
    for (const other of others) {
      const normalizedOtherPhone = normalizePhone(other.phone);
      ticketsMap.set(normalizedOtherPhone, {
        status: 'ACTIVE',
        cancelledAt: null,
        cancellationReason: null,
        isTicketScanned: false,
        ticketScannedAt: null,
        ticketScannedBy: null
      });
    }

    // Create enrollment
    const enrollment = new EventEnrollment({
      paymentId: payment.paymentId || payment.orderId,
      orderId: payment.orderId,
      userId: buyerUser._id,
      eventId: payment.eventId,
      ticketCount: totalTickets,
      tierName: tierName || null,
      ticketPrice: ticketPrice,
      tickets: ticketsMap
    });

    await enrollment.save();

    console.log('[ENROLLMENT] Enrollment created successfully:', {
      enrollmentId: enrollment._id,
      buyerId: buyerUser._id,
      eventId: payment.eventId,
      ticketCount: totalTickets,
      tickets: Array.from(ticketsMap.keys())
    });

    // Fetch event details for email
    let event = null;
    if (payment.eventId) {
      event = await Event.findById(payment.eventId);

      // Confirm seat booking and assign seats to tickets
      if (event?.hasSeatArrangement) {
        console.log('[ENROLLMENT:SEAT] Event has seat arrangement, processing seats', {
          eventId: event._id,
          orderId: payment.orderId,
          enrollmentId: enrollment._id,
          hasSeatArrangement: event.hasSeatArrangement
        });

        try {
          // Confirm seat booking (RESERVED -> BOOKED)
          console.log('[ENROLLMENT:SEAT] Calling confirmSeatBooking', {
            orderId: payment.orderId,
            enrollmentId: enrollment._id
          });

          const confirmStart = Date.now();
          await confirmSeatBooking({
            orderId: payment.orderId,
            enrollmentId: enrollment._id,
          });
          const confirmDuration = Date.now() - confirmStart;

          console.log('[ENROLLMENT:SEAT] confirmSeatBooking completed', {
            orderId: payment.orderId,
            durationMs: confirmDuration
          });

          // Assign seats to tickets in enrollment
          const { selectedSeats } = payment.metadata || {};
          console.log('[ENROLLMENT:SEAT] Assigning seats to tickets', {
            enrollmentId: enrollment._id,
            selectedSeatsFromMetadata: selectedSeats,
            ticketCount: enrollment.tickets?.size || 0
          });

          if (selectedSeats && selectedSeats.length > 0) {
            const assignmentResults = [];

            for (const { phone, seatLabel } of selectedSeats) {
              const normalizedPhone = normalizePhone(phone);
              const ticketData = enrollment.tickets.get(normalizedPhone);

              if (ticketData) {
                enrollment.tickets.set(normalizedPhone, {
                  ...ticketData,
                  assignedSeat: seatLabel,
                });
                assignmentResults.push({
                  phone: normalizedPhone,
                  seatLabel,
                  status: 'assigned'
                });
              } else {
                assignmentResults.push({
                  phone: normalizedPhone,
                  seatLabel,
                  status: 'ticket_not_found'
                });
              }
            }

            await enrollment.save();

            console.log('[ENROLLMENT:SEAT] Seat assignment completed', {
              enrollmentId: enrollment._id,
              totalSeats: selectedSeats.length,
              assignmentResults
            });
          } else {
            console.log('[ENROLLMENT:SEAT] No selectedSeats in metadata - skipping assignment', {
              enrollmentId: enrollment._id,
              metadataKeys: Object.keys(payment.metadata || {})
            });
          }
        } catch (seatError) {
          console.error('[ENROLLMENT:SEAT] FAILED - Seat confirmation/assignment error', {
            orderId: payment.orderId,
            enrollmentId: enrollment._id,
            error: seatError.message,
            stack: seatError.stack
          });
          // Continue - enrollment is created, seats can be manually fixed by admin
        }
      } else {
        console.log('[ENROLLMENT:SEAT] Event does not have seat arrangement - skipping', {
          eventId: event?._id,
          hasSeatArrangement: event?.hasSeatArrangement
        });
      }
      if (event) {
        event.ticketsSold = (event.ticketsSold || 0) + totalTickets;

        // Decrement availableSeats if it exists
        if (event.availableSeats != null && event.availableSeats > 0) {
          event.availableSeats = Math.max(0, event.availableSeats - totalTickets);
        }

        await event.save();

        console.log('[ENROLLMENT] Event ticket counts updated:', {
          eventId: event._id,
          ticketsSold: event.ticketsSold,
          availableSeats: event.availableSeats
        });
      }
    }

    // Return enrollment data for email sending
    return {
      enrollment,
      buyerUser,
      otherUsers,
      event
    };

  } catch (error) {
    console.error('[ENROLLMENT] Error creating enrollment:', error);
    // Don't throw error - webhook should still succeed even if enrollment fails
    return null;
  }
};

/**
 * Send enrollment confirmation via WhatsApp and Email
 * Generates individual QR codes, uploads to Cloudinary, and sends:
 * - WhatsApp messages to ALL ticket holders (required)
 * - Emails ONLY to ticket holders who have email addresses (optional)
 *
 * @param {Object} payment - Payment document from database
 * @param {Object} enrollment - Enrollment document from database
 * @param {Object} buyerUser - Buyer user document
 * @param {Array<Object>} otherUsers - Array of other ticket holder users with details
 * @param {Object} event - Event document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const sendEnrollmentEmails = async (payment, enrollment, buyerUser, otherUsers, event) => {
  try {
    const totalTicketHolders = 1 + otherUsers.length;
    console.log(`[WEBHOOK-NOTIFY] Preparing ticket notifications for ${totalTicketHolders} ticket holder(s)`);
    console.log(`[WEBHOOK-NOTIFY] Buyer info:`, {
      name: payment.metadata?.buyer?.name,
      email: payment.metadata?.buyer?.email || '(no email)',
      phone: payment.metadata?.buyer?.phone
    });

    // Helper to normalize phone numbers (extract last 10 digits)
    // Used for QR code data to match tickets Map keys
    const normalizePhone = (phone) => {
      if (phone && phone.length > 10) {
        return phone.slice(-10);
      }
      return phone;
    };

    const emails = [];
    const whatsappMessages = [];
    const eventName = event?.title || event?.name || 'Event';
    const eventDate = event?.startDate ? new Date(event.startDate).toLocaleDateString('en-US', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }) : '';
    const eventLocation = event?.location || event?.city || '';

    // Process buyer's ticket
    try {
      const buyerPhone = payment.metadata.buyer.phone;
      const normalizedBuyerPhone = normalizePhone(buyerPhone);
      console.log(`[WEBHOOK-NOTIFY] Processing buyer ticket for phone: ${buyerPhone} (normalized: ${normalizedBuyerPhone})`);

      // Build QR scan URL for ticket
      const buyerQrScanUrl = `https://motivata.synquic.com/api/app/tickets/qr-scan?enrollmentId=${enrollment._id.toString()}&userId=${buyerUser._id.toString()}&eventId=${payment.eventId.toString()}&phone=${normalizedBuyerPhone}`;

      let buyerTicketBuffer;
      let buyerTicketUrl;
      let buyerTicketFilename;

      try {
        // Try to generate ticket image with embedded QR code
        buyerTicketBuffer = await generateTicketImage({
          qrData: buyerQrScanUrl,
          eventName,
          eventMode: event?.mode || 'OFFLINE',
          eventLocation: event?.location || event?.city || '',
          eventStartDate: event?.startDate,
          eventEndDate: event?.endDate,
          ticketCount: 1,
          ticketPrice: payment.metadata?.tierName ? `${payment.finalAmount / (payment.metadata?.totalTickets || 1)}` : (event?.price || ''),
          venueName: event?.venue || event?.location || '',
          bookingId: enrollment._id.toString()
        });

        buyerTicketFilename = generateTicketFilename({
          eventName,
          phone: payment.metadata.buyer.phone
        });

        console.log(`[WEBHOOK-NOTIFY] ✓ Buyer ticket image generated: ${buyerTicketFilename} (${buyerTicketBuffer.length} bytes)`);

        // Upload ticket image to Cloudinary for WhatsApp
        buyerTicketUrl = await uploadTicketImageToCloudinary({
          imageBuffer: buyerTicketBuffer,
          enrollmentId: enrollment._id.toString(),
          phone: payment.metadata.buyer.phone,
          eventName
        });
      } catch (ticketImageErr) {
        // Fallback to QR-only if ticket image generation fails
        console.log(`[WEBHOOK-NOTIFY] Ticket image FAILED, falling back to QR-only: ${ticketImageErr.message}`);

        buyerTicketBuffer = await generateTicketQRCode({
          enrollmentId: enrollment._id.toString(),
          userId: buyerUser._id.toString(),
          eventId: payment.eventId.toString(),
          phone: normalizedBuyerPhone
        });

        buyerTicketFilename = generateQRFilename({
          eventName,
          phone: payment.metadata.buyer.phone
        });

        buyerTicketUrl = await uploadQRCodeToCloudinary({
          qrBuffer: buyerTicketBuffer,
          enrollmentId: enrollment._id.toString(),
          phone: payment.metadata.buyer.phone,
          eventName
        });

        console.log(`[WEBHOOK-NOTIFY] ✓ QR code fallback uploaded: ${buyerTicketUrl}`);
      }

      // Add WhatsApp message for buyer (always)
      whatsappMessages.push({
        phone: payment.metadata.buyer.phone,
        name: payment.metadata.buyer.name,
        email: payment.metadata.buyer.email || '',
        eventName,
        qrCodeUrl: buyerTicketUrl,
        // Logging parameters
        eventId: payment.eventId?.toString(),
        orderId: payment.orderId,
        userId: buyerUser._id.toString(),
        enrollmentId: enrollment._id.toString()
      });

      console.log(`[WEBHOOK-NOTIFY] ✓ Buyer WhatsApp message queued`);

      // Add email for buyer only if email exists
      if (payment.metadata?.buyer?.email) {
        const buyerEmailData = {
          email: payment.metadata.buyer.email,
          phone: payment.metadata.buyer.phone,
          userId: buyerUser._id.toString(),
          eventId: payment.eventId.toString(),
          enrollmentId: enrollment._id.toString(),
          name: payment.metadata.buyer.name,
          eventName,
          eventDate,
          eventLocation,
          isBuyer: true
        };

        emails.push({
          to: buyerEmailData.email,
          subject: `Your Ticket - ${eventName}`,
          html: generateTicketEmail(buyerEmailData),
          text: generateTicketEmailText(buyerEmailData),
          attachments: [
            {
              filename: buyerTicketFilename,
              content: buyerTicketBuffer,
              contentType: 'image/png'
            }
          ],
          // Logging parameters
          category: 'TICKET',
          eventId: payment.eventId?.toString(),
          orderId: payment.orderId,
          userId: buyerUser._id.toString(),
          enrollmentId: enrollment._id.toString()
        });

        console.log(`[WEBHOOK-NOTIFY] ✓ Buyer email queued (${buyerEmailData.email})`);
      } else {
        console.log(`[WEBHOOK-NOTIFY] ℹ Buyer has no email - skipping email notification`);
      }
    } catch (error) {
      console.error(`[WEBHOOK-NOTIFY] ✗ Failed to process buyer ticket: ${error.message}`);
    }

    // Process other ticket holders
    console.log(`[WEBHOOK-NOTIFY] Processing ${otherUsers.length} other ticket holder(s)`);
    for (const { user, details } of otherUsers) {
      try {
        const otherPhone = details.phone;
        const normalizedOtherPhone = normalizePhone(otherPhone);
        console.log(`[WEBHOOK-NOTIFY] Processing ticket for phone: ${otherPhone} (normalized: ${normalizedOtherPhone})`);

        // Build QR scan URL for ticket
        const otherQrScanUrl = `https://motivata.synquic.com/api/app/tickets/qr-scan?enrollmentId=${enrollment._id.toString()}&userId=${user._id.toString()}&eventId=${payment.eventId.toString()}&phone=${normalizedOtherPhone}`;

        let ticketBuffer;
        let ticketUrl;
        let ticketFilename;

        try {
          // Try to generate ticket image with embedded QR code
          ticketBuffer = await generateTicketImage({
            qrData: otherQrScanUrl,
            eventName,
            eventMode: event?.mode || 'OFFLINE',
            eventLocation: event?.location || event?.city || '',
            eventStartDate: event?.startDate,
            eventEndDate: event?.endDate,
            ticketCount: 1,
            ticketPrice: payment.metadata?.tierName ? `${payment.finalAmount / (payment.metadata?.totalTickets || 1)}` : (event?.price || ''),
            venueName: event?.venue || event?.location || '',
            bookingId: enrollment._id.toString()
          });

          ticketFilename = generateTicketFilename({
            eventName,
            phone: details.phone
          });

          console.log(`[WEBHOOK-NOTIFY] ✓ Ticket image generated for ${details.phone}: ${ticketFilename} (${ticketBuffer.length} bytes)`);

          // Upload ticket image to Cloudinary for WhatsApp
          ticketUrl = await uploadTicketImageToCloudinary({
            imageBuffer: ticketBuffer,
            enrollmentId: enrollment._id.toString(),
            phone: details.phone,
            eventName
          });
        } catch (ticketImageErr) {
          // Fallback to QR-only if ticket image generation fails
          console.warn(`[WEBHOOK-NOTIFY] Ticket image failed for ${details.phone}, falling back to QR-only: ${ticketImageErr.message}`);

          ticketBuffer = await generateTicketQRCode({
            enrollmentId: enrollment._id.toString(),
            userId: user._id.toString(),
            eventId: payment.eventId.toString(),
            phone: normalizedOtherPhone
          });

          ticketFilename = generateQRFilename({
            eventName,
            phone: details.phone
          });

          ticketUrl = await uploadQRCodeToCloudinary({
            qrBuffer: ticketBuffer,
            enrollmentId: enrollment._id.toString(),
            phone: details.phone,
            eventName
          });

          console.log(`[WEBHOOK-NOTIFY] ✓ QR code fallback uploaded for ${details.phone}: ${ticketUrl}`);
        }

        // Add WhatsApp message (always)
        whatsappMessages.push({
          phone: details.phone,
          name: details.name,
          email: details.email || '',
          eventName,
          qrCodeUrl: ticketUrl,
          // Logging parameters
          eventId: payment.eventId?.toString(),
          orderId: payment.orderId,
          userId: user._id.toString(),
          enrollmentId: enrollment._id.toString()
        });

        console.log(`[WEBHOOK-NOTIFY] ✓ WhatsApp message queued for ${details.phone}`);

        // Add email only if email exists
        if (details.email) {
          const emailData = {
            email: details.email,
            phone: details.phone,
            userId: user._id.toString(),
            eventId: payment.eventId.toString(),
            enrollmentId: enrollment._id.toString(),
            name: details.name,
            eventName,
            eventDate,
            eventLocation,
            isBuyer: false
          };

          emails.push({
            to: emailData.email,
            subject: `Your Ticket - ${eventName}`,
            html: generateTicketEmail(emailData),
            text: generateTicketEmailText(emailData),
            attachments: [
              {
                filename: ticketFilename,
                content: ticketBuffer,
                contentType: 'image/png'
              }
            ],
            // Logging parameters
            category: 'TICKET',
            eventId: payment.eventId?.toString(),
            orderId: payment.orderId,
            userId: user._id.toString(),
            enrollmentId: enrollment._id.toString()
          });

          console.log(`[WEBHOOK-NOTIFY] ✓ Email queued for ${details.email}`);
        } else {
          console.log(`[WEBHOOK-NOTIFY] ℹ ${details.phone} has no email - skipping email notification`);
        }
      } catch (error) {
        console.error(`[WEBHOOK-NOTIFY] ✗ Failed to process ticket for ${details.phone}: ${error.message}`);
      }
    }

    // Summary
    console.log(`[WEBHOOK-NOTIFY] === Notification Summary ===`);
    console.log(`[WEBHOOK-NOTIFY] WhatsApp messages queued: ${whatsappMessages.length}`);
    console.log(`[WEBHOOK-NOTIFY] Email messages queued: ${emails.length}`);

    // Send WhatsApp messages (to all ticket holders)
    if (whatsappMessages.length > 0) {
      try {
        console.log(`[WEBHOOK-NOTIFY] Sending ${whatsappMessages.length} WhatsApp message(s)...`);
        await sendBulkTicketWhatsApp(whatsappMessages);
        console.log('[WEBHOOK-NOTIFY] ✓ WhatsApp notifications sent successfully');
      } catch (whatsappError) {
        console.error(`[WEBHOOK-NOTIFY] ✗ WhatsApp sending failed: ${whatsappError.message}`);
        // Continue with emails even if WhatsApp fails
      }
    }

    // Send emails (only to those with email addresses)
    if (emails.length > 0) {
      try {
        console.log(`[WEBHOOK-NOTIFY] Sending ${emails.length} email(s)...`);
        await sendBulkEmails(emails);
        console.log('[WEBHOOK-NOTIFY] ✓ Email notifications sent successfully');
      } catch (emailError) {
        console.error(`[WEBHOOK-NOTIFY] ✗ Email sending failed: ${emailError.message}`);
      }
    } else {
      console.log('[WEBHOOK-NOTIFY] ℹ No emails to send (no ticket holders have email addresses)');
    }

    console.log('[WEBHOOK-NOTIFY] ✓ Notification process completed');

  } catch (error) {
    console.error(`[WEBHOOK-NOTIFY] ✗ Error in notification process: ${error.message}`);
    console.error(`[WEBHOOK-NOTIFY] Error stack:`, error.stack);
    // Don't throw error - webhook should still succeed even if notifications fail
  }
};

/**
 * Release voucher claim when payment fails
 * Extracts voucher info from payment metadata/notes and releases the claim
 * Only releases phones that actually exist in the voucher's claimedPhones
 *
 * @param {Object} payment - Payment document from database
 * @param {Object} [payment.metadata] - Payment metadata
 * @param {string} [payment.metadata.voucherId] - Voucher ID if voucher was claimed
 * @param {Array<string>} [payment.metadata.voucherPhones] - Phone numbers that claimed the voucher
 * @param {Object} [payment.metadata.buyer] - Buyer info with phone
 * @param {Array<Object>} [payment.metadata.others] - Other ticket holders with phones
 *
 * @returns {Promise<void>}
 * @private
 */
const releaseVoucherClaim = async (payment) => {
  try {
    const metadata = payment.metadata || {};
    const { voucherId, voucherClaimedPhones } = metadata;

    if (!voucherId) {
      console.log('[VOUCHER-RELEASE] No voucher ID found in payment metadata');
      return;
    }

    // Use voucherClaimedPhones from metadata - these are the phones that were actually claimed
    let phonesToRelease = voucherClaimedPhones || [];

    if (phonesToRelease.length === 0) {
      console.log('[VOUCHER-RELEASE] No voucherClaimedPhones found in payment metadata');
      return;
    }

    console.log('[VOUCHER-RELEASE] Releasing voucher claim:', {
      voucherId,
      phones: phonesToRelease
    });

    // Fetch voucher to verify phones exist in claimedPhones
    const voucher = await Voucher.findById(voucherId);

    if (!voucher) {
      console.warn('[VOUCHER-RELEASE] Voucher not found:', voucherId);
      return;
    }

    // Filter to only phones that exist in claimedPhones (safety check)
    const phonesInVoucher = phonesToRelease.filter(phone =>
      voucher.claimedPhones.includes(phone)
    );

    if (phonesInVoucher.length === 0) {
      console.log('[VOUCHER-RELEASE] No matching phones found in voucher claimedPhones');
      return;
    }

    console.log('[VOUCHER-RELEASE] Found matching phones in claimedPhones:', {
      voucherId,
      matchingPhones: phonesInVoucher,
      totalToRelease: phonesInVoucher.length
    });

    // Release the voucher for matching phones (removes from claimedPhones, no usageCount change)
    const updatedVoucher = await Voucher.releaseVoucher(voucherId, phonesInVoucher);

    if (updatedVoucher) {
      console.log('[VOUCHER-RELEASE] ✓ Voucher claim released successfully:', {
        voucherId,
        releasedPhones: phonesInVoucher
      });
    } else {
      console.warn('[VOUCHER-RELEASE] Failed to update voucher:', voucherId);
    }
  } catch (error) {
    console.error('[VOUCHER-RELEASE] ✗ Error releasing voucher claim:', error.message);
    // Don't throw - webhook should still succeed even if voucher release fails
  }
};

/**
 * Log customer details from payment metadata
 * Logs all customer information for club/combo purchases
 *
 * @param {Object} payment - Payment document from database
 * @param {Object} [payment.metadata] - Payment metadata
 * @param {Array} [payment.metadata.customers] - Array of customers
 *
 * @returns {void}
 * @private
 */
const logCustomerDetails = (payment) => {
  if (payment.metadata?.customers && Array.isArray(payment.metadata.customers)) {
    const customers = payment.metadata.customers;
    console.log('=== Club/Combo Purchase - Customer Details ===');
    console.log(`Number of customers: ${customers.length}`);
    customers.forEach((customer, index) => {
      console.log(`Customer ${index + 1}:`, {
        name: customer.name || 'N/A',
        email: customer.email || 'N/A',
        phone: customer.phone || 'N/A'
      });
    });
    console.log('============================================');
  }
};

/**
 * Send voucher QR codes via WhatsApp to all claimed phone numbers
 * Generates QR codes for each phone in metadata and sends via WhatsApp
 *
 * @param {Object} payment - Payment document from database
 * @param {Object} [payment.metadata] - Payment metadata
 * @param {string} [payment.metadata.voucherId] - Voucher ID if voucher was claimed
 * @param {Object} [payment.metadata.buyer] - Buyer info with phone and name
 * @param {Array<Object>} [payment.metadata.others] - Other ticket holders with phones and names
 *
 * @returns {Promise<void>}
 * @private
 */
const sendVoucherQRs = async (payment) => {
  try {
    const metadata = payment.metadata || {};
    const { voucherId, voucherClaimedPhones } = metadata;

    if (!voucherId) {
      console.log('[VOUCHER-QR] No voucher ID found in payment metadata - skipping voucher QR sending');
      return;
    }

    if (!voucherClaimedPhones || voucherClaimedPhones.length === 0) {
      console.log('[VOUCHER-QR] No voucherClaimedPhones in metadata - skipping voucher QR sending');
      return;
    }

    console.log('[VOUCHER-QR] ========== STARTING VOUCHER QR SENDING ==========');
    console.log('[VOUCHER-QR] Voucher ID:', voucherId);
    console.log('[VOUCHER-QR] Claimed phones:', voucherClaimedPhones);

    // Fetch voucher details
    const voucher = await Voucher.findById(voucherId);

    if (!voucher) {
      console.warn('[VOUCHER-QR] Voucher not found:', voucherId);
      return;
    }

    console.log('[VOUCHER-QR] Voucher found:', {
      code: voucher.code,
      title: voucher.title
    });

    // Build phone to name map from buyer and others
    const phoneNameMap = new Map();

    if (metadata.buyer?.phone) {
      const normalizedPhone = metadata.buyer.phone.slice(-10);
      phoneNameMap.set(normalizedPhone, metadata.buyer.name || 'Customer');
    }

    if (metadata.others && Array.isArray(metadata.others)) {
      for (const other of metadata.others) {
        if (other.phone) {
          const normalizedPhone = other.phone.slice(-10);
          phoneNameMap.set(normalizedPhone, other.name || 'Customer');
        }
      }
    }

    // Use voucherClaimedPhones from metadata - these are the phones that were actually claimed
    const phonesToSend = voucherClaimedPhones.map(phone => ({
      phone,
      name: phoneNameMap.get(phone) || 'Customer'
    }));

    console.log('[VOUCHER-QR] Phones to send voucher QR:', phonesToSend);

    // Confirm voucher claim - increment usageCount for successful payment
    try {
      const confirmedVoucher = await Voucher.confirmVoucherClaim(voucherId, phonesToSend.length);
      if (confirmedVoucher) {
        console.log('[VOUCHER-QR] ✓ Voucher claim confirmed:', {
          voucherId,
          phoneCount: phonesToSend.length,
          newUsageCount: confirmedVoucher.usageCount
        });
      } else {
        console.warn('[VOUCHER-QR] Failed to confirm voucher claim:', voucherId);
      }
    } catch (confirmError) {
      console.error('[VOUCHER-QR] ✗ Error confirming voucher claim:', confirmError.message);
      // Continue with QR sending even if confirmation fails
    }

    // Generate QR codes and prepare WhatsApp messages
    const whatsappMessages = [];

    for (const { phone, name } of phonesToSend) {
      try {
        console.log(`[VOUCHER-QR] Processing voucher QR for phone: ${phone}`);

        // Generate voucher QR code
        const qrBuffer = await generateVoucherQRCode({
          phone,
          voucherCode: voucher.code
        });

        console.log(`[VOUCHER-QR] ✓ QR code generated for ${phone} (${qrBuffer.length} bytes)`);

        // Upload QR to Cloudinary
        const qrUrl = await uploadVoucherQRCodeToCloudinary({
          qrBuffer,
          voucherCode: voucher.code,
          phone
        });

        console.log(`[VOUCHER-QR] ✓ QR code uploaded for ${phone}: ${qrUrl}`);

        // Add to WhatsApp messages queue
        whatsappMessages.push({
          phone,
          name,
          voucherTitle: voucher.title,
          qrCodeUrl: qrUrl,
          // Logging parameter
          voucherId: voucherId
        });

        console.log(`[VOUCHER-QR] ✓ WhatsApp message queued for ${phone}`);
      } catch (error) {
        console.error(`[VOUCHER-QR] ✗ Failed to process voucher QR for ${phone}:`, error.message);
        // Continue with other phones even if one fails
      }
    }

    // Send WhatsApp messages
    if (whatsappMessages.length > 0) {
      try {
        console.log(`[VOUCHER-QR] Sending ${whatsappMessages.length} voucher WhatsApp message(s)...`);
        await sendBulkVoucherWhatsApp(whatsappMessages);
        console.log('[VOUCHER-QR] ✓ Voucher WhatsApp messages sent successfully');
      } catch (whatsappError) {
        console.error(`[VOUCHER-QR] ✗ Voucher WhatsApp sending failed:`, whatsappError.message);
      }
    }

    console.log('[VOUCHER-QR] ========== VOUCHER QR SENDING COMPLETE ==========');

  } catch (error) {
    console.error('[VOUCHER-QR] ✗ Error in voucher QR sending process:', error.message);
    // Don't throw - webhook should still succeed even if voucher QR sending fails
  }
};

/**
 * Confirm session booking after successful payment
 * Updates booking status, increments session booked slots, and sends Calendly link
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const confirmSessionBooking = async (payment) => {
  try {
    console.log('[SESSION-WEBHOOK] ========== CONFIRM SESSION BOOKING START ==========');
    console.log('[SESSION-WEBHOOK] Payment orderId:', payment.orderId);
    console.log('[SESSION-WEBHOOK] Payment type:', payment.type);
    console.log('[SESSION-WEBHOOK] Payment status:', payment.status);
    console.log('[SESSION-WEBHOOK] Payment metadata:', JSON.stringify(payment.metadata, null, 2));

    const { bookingReference } = payment.metadata || {};

    if (!bookingReference) {
      console.error('[SESSION-WEBHOOK] FAILED: No booking reference found in payment metadata');
      console.log('[SESSION-WEBHOOK] Available metadata keys:', Object.keys(payment.metadata || {}));
      return;
    }

    console.log('[SESSION-WEBHOOK] Looking for booking with reference:', bookingReference);

    // Find the booking
    const booking = await SessionBooking.findOne({ bookingReference });

    if (!booking) {
      console.error('[SESSION-WEBHOOK] FAILED: Booking not found for reference:', bookingReference);
      // Try to find any booking with similar reference for debugging
      const allBookings = await SessionBooking.find({}).select('bookingReference status').limit(5);
      console.log('[SESSION-WEBHOOK] Recent bookings in DB:', allBookings.map(b => ({ ref: b.bookingReference, status: b.status })));
      return;
    }

    console.log('[SESSION-WEBHOOK] Found booking:', {
      _id: booking._id,
      bookingReference: booking.bookingReference,
      currentStatus: booking.status,
      currentPaymentStatus: booking.paymentStatus,
      sessionId: booking.sessionId,
      userId: booking.userId
    });

    // Check if booking is already confirmed
    if (booking.paymentStatus === 'paid' && booking.status === 'confirmed') {
      console.log('[SESSION-WEBHOOK] Booking already confirmed, skipping update');
      return;
    }

    // Find the session
    console.log('[SESSION-WEBHOOK] Looking for session:', booking.sessionId);
    const session = await Session.findById(booking.sessionId);

    if (!session) {
      console.error('[SESSION-WEBHOOK] FAILED: Session not found for booking');
      return;
    }

    console.log('[SESSION-WEBHOOK] Found session:', {
      _id: session._id,
      title: session.title
    });

    // Update booking status
    console.log('[SESSION-WEBHOOK] Updating booking status from pending to confirmed...');
    booking.paymentStatus = 'paid';
    booking.status = 'confirmed';
    await booking.save();

    console.log('[SESSION-WEBHOOK] Booking updated successfully:', {
      bookingReference: booking.bookingReference,
      newStatus: booking.status,
      newPaymentStatus: booking.paymentStatus
    });

    console.log('[SESSION-WEBHOOK] Session booking confirmed successfully');
    console.log('[SESSION-WEBHOOK] ========== CONFIRM SESSION BOOKING END ==========');

  } catch (error) {
    console.error('[SESSION-WEBHOOK] EXCEPTION in confirmSessionBooking:', error.message);
    console.error('[SESSION-WEBHOOK] Stack:', error.stack);
    // Don't throw - webhook should still succeed
  }
};

/**
 * Send session booking confirmation (WITHOUT Calendly link)
 * Calendly link is only shown in the app UI (session card and profile section)
 * Sends to both email and WhatsApp if available
 *
 * @param {Object} payment - Payment document
 * @param {Object} booking - SessionBooking document
 * @param {Object} session - Session document
 *
 * @returns {Promise<void>}
 * @private
 */
const sendSessionConfirmation = async (payment, booking, session) => {
  try {
    console.log('[SESSION-CONFIRM] Sending session booking confirmation (without Calendly link)');

    const { buyer } = payment.metadata || {};

    // NOTE: We intentionally DO NOT send calendlyLink in notifications
    // Users will see the Calendly link only in the app:
    // 1. On the session card (after booking is confirmed)
    // 2. In the profile section under "My Bookings"

    // Prepare notification data
    const userEmail = booking.userEmail || buyer?.email;
    const userPhone = booking.userPhone || buyer?.phone;
    const userName = buyer?.name || 'Customer';

    console.log('[SESSION-CONFIRM] Recipient info:', {
      email: userEmail || '(no email)',
      phone: userPhone || '(no phone)',
    });

    // Send email notification
    if (userEmail) {
      try {
        const emailContent = {
          to: userEmail,
          subject: `Session Booking Confirmed - ${session.title}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2>Your Session Booking is Confirmed! 🎉</h2>
              <p>Hi ${userName},</p>
              <p>Thank you for booking <strong>${session.title}</strong> with ${session.host}.</p>

              <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0;">
                <h3 style="margin-top: 0;">Booking Details</h3>
                <p><strong>Session:</strong> ${session.title}</p>
                <p><strong>Host:</strong> ${session.host}</p>
                <p><strong>Duration:</strong> ${session.duration} minutes</p>
                <p><strong>Booking Reference:</strong> ${booking.bookingReference}</p>
                <p><strong>Amount Paid:</strong> ₹${booking.amountPaid}</p>
              </div>

              <div style="background-color: #e8f4fd; padding: 20px; border-radius: 8px; margin: 20px 0;">
                <h3 style="margin-top: 0;">📅 Next Steps</h3>
                <p>Open the Motivata app to schedule your session. You'll find the scheduling link in:</p>
                <ul>
                  <li>Your session card</li>
                  <li>Profile → My Bookings section</li>
                </ul>
              </div>

              <p style="color: #666; font-size: 12px; margin-top: 30px;">
                If you have any questions, please contact us at support@motivata.in
              </p>
            </div>
          `,
          text: `Your Session Booking is Confirmed! 🎉

Hi ${userName},

Thank you for booking "${session.title}" with ${session.host}.

Booking Details:
- Session: ${session.title}
- Host: ${session.host}
- Duration: ${session.duration} minutes
- Booking Reference: ${booking.bookingReference}
- Amount Paid: ₹${booking.amountPaid}

Next Steps:
Open the Motivata app to schedule your session. You'll find the scheduling link in:
- Your session card
- Profile → My Bookings section

If you have any questions, please contact us at support@motivata.in
`,
          // Logging parameters
          category: 'SESSION_BOOKING',
          sessionId: session._id?.toString(),
          orderId: payment.orderId,
          bookingReference: booking.bookingReference
        };

        await sendBulkEmails([emailContent]);
        console.log('[SESSION-CONFIRM] ✓ Email sent successfully');
      } catch (emailError) {
        console.error('[SESSION-CONFIRM] ✗ Email sending failed:', emailError.message);
      }
    } else {
      console.log('[SESSION-CONFIRM] ℹ No email address - skipping email notification');
    }

    // Send WhatsApp notification
    if (userPhone) {
      try {
        // Import WhatsApp utility dynamically
        const { sendWhatsAppMessage } = await import('../../utils/whatsapp.util.js');

        let message = `🎉 *Session Booking Confirmed!*\n\n`;
        message += `Hi ${userName},\n\n`;
        message += `Your booking for *${session.title}* with ${session.host} is confirmed!\n\n`;
        message += `📋 *Booking Details*\n`;
        message += `• Reference: ${booking.bookingReference}\n`;
        message += `• Duration: ${session.duration} minutes\n`;
        message += `• Amount: ₹${booking.amountPaid}\n\n`;
        message += `📅 *Next Steps*\n`;
        message += `Open the Motivata app to schedule your session. You'll find the scheduling link in your session card or Profile → My Bookings.\n`;

        await sendWhatsAppMessage({
          phone: userPhone,
          message,
          // Logging parameters
          category: 'SESSION_BOOKING',
          sessionId: session._id?.toString(),
          orderId: payment.orderId,
          bookingReference: booking.bookingReference
        });

        console.log('[SESSION-CONFIRM] ✓ WhatsApp message sent successfully');
      } catch (whatsappError) {
        console.error('[SESSION-CONFIRM] ✗ WhatsApp sending failed:', whatsappError.message);
      }
    } else {
      console.log('[SESSION-CONFIRM] ℹ No phone number - skipping WhatsApp notification');
    }

    console.log('[SESSION-CONFIRM] ✓ Session confirmation notifications completed');

  } catch (error) {
    console.error('[SESSION-CONFIRM] ✗ Error sending session confirmation:', error.message);
    // Don't throw - webhook should still succeed
  }
};

/**
 * Handle session booking failure/cancellation
 * Updates booking status and releases the pending slot
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const cancelSessionBooking = async (payment) => {
  try {
    console.log('[SESSION-WEBHOOK] Handling session booking failure for payment:', payment.orderId);

    const { bookingReference } = payment.metadata || {};

    if (!bookingReference) {
      console.log('[SESSION-WEBHOOK] No booking reference found - skipping');
      return;
    }

    // Find the booking
    const booking = await SessionBooking.findOne({ bookingReference });

    if (!booking) {
      console.log('[SESSION-WEBHOOK] Booking not found for reference:', bookingReference);
      return;
    }

    // Only cancel if booking is still pending
    if (booking.status !== 'pending') {
      console.log('[SESSION-WEBHOOK] Booking is not pending, skipping cancellation:', booking.status);
      return;
    }

    // Cancel the booking
    await booking.cancel('admin', 'Payment failed');

    console.log('[SESSION-WEBHOOK] ✓ Session booking cancelled:', bookingReference);

  } catch (error) {
    console.error('[SESSION-WEBHOOK] ✗ Error cancelling session booking:', error.message);
    // Don't throw - webhook should still succeed
  }
};

/**
 * Handle session booking refund
 * Updates booking status and releases the session slot
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handleSessionRefund = async (payment) => {
  try {
    console.log('[SESSION-REFUND] Starting session refund for payment:', payment.orderId);

    const { bookingReference } = payment.metadata || {};

    if (!bookingReference) {
      console.log('[SESSION-REFUND] No booking reference found - skipping');
      return;
    }

    // Find the booking
    const booking = await SessionBooking.findOne({ bookingReference });

    if (!booking) {
      console.log('[SESSION-REFUND] Booking not found for reference:', bookingReference);
      return;
    }

    // Update booking status
    booking.paymentStatus = 'refunded';
    booking.status = 'cancelled';
    booking.cancelledAt = new Date();
    booking.cancellationReason = 'Payment refunded';
    booking.cancelledBy = 'admin';
    await booking.save();

    console.log('[SESSION-REFUND] Booking marked as refunded:', bookingReference);

    // Release the session slot
    if (payment.sessionId) {
      const session = await Session.findById(payment.sessionId);
      if (session) {
        await session.cancelBooking();
        console.log('[SESSION-REFUND] Session slot released:', {
          sessionId: session._id,
          bookedSlots: session.bookedSlots
        });
      }
    }

    console.log('[SESSION-REFUND] ✓ Session refund processed successfully');

  } catch (error) {
    console.error('[SESSION-REFUND] ✗ Error processing session refund:', error.message);
    // Don't throw - webhook should still succeed
  }
};

/**
 * Count one use against a student referral code, now that the money has cleared.
 *
 * This is the ONLY place usedCount goes up. Validation at checkout is
 * deliberately read-only, so a student who merely checks a code — or abandons
 * the payment — never burns one of its uses.
 *
 * Idempotent in practice: the callers bail out before reaching here when a
 * payment is already marked SUCCESS, so a retried webhook won't double count.
 *
 * @param {Object} payment - Payment document from database
 * @returns {Promise<void>}
 * @private
 */
const consumeReferralCode = async (payment) => {
  const referralCodeId = payment.metadata?.referralCodeId;

  if (!referralCodeId) {
    return;
  }

  try {
    const updated = await ReferralCode.consume(referralCodeId);

    if (updated) {
      console.log('[REFERRAL-WEBHOOK] Use counted:', {
        code: updated.code,
        usedCount: updated.usedCount,
        maxUses: updated.maxUses ?? 'Unlimited',
      });
    } else {
      // The code ran out or was deleted between checkout and payment. The
      // membership is paid for and stays valid — this is only a reporting gap.
      console.warn(
        '[REFERRAL-WEBHOOK] Could not count use (exhausted or removed):',
        referralCodeId
      );
    }
  } catch (error) {
    console.error('[REFERRAL-WEBHOOK] Error counting referral use:', error.message);
  }
};

/**
 * Give a referral use back after a refund, so the code is not silently burned.
 *
 * @param {Object} payment - Payment document from database
 * @returns {Promise<void>}
 * @private
 */
const releaseReferralCode = async (payment) => {
  const referralCodeId = payment.metadata?.referralCodeId;

  if (!referralCodeId) {
    return;
  }

  try {
    const updated = await ReferralCode.release(referralCodeId);

    if (updated) {
      console.log('[REFERRAL-REFUND] Use returned:', {
        code: updated.code,
        usedCount: updated.usedCount,
      });
    }
  } catch (error) {
    console.error('[REFERRAL-REFUND] Error returning referral use:', error.message);
  }
};

/**
 * Confirm membership payment and activate membership
 * Updates UserMembership status and increments plan purchase count
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const confirmMembershipPayment = async (payment) => {
  try {
    console.log('[MEMBERSHIP-WEBHOOK] Starting membership payment confirmation');
    console.log('[MEMBERSHIP-WEBHOOK] Payment orderId:', payment.orderId);
    console.log('[MEMBERSHIP-WEBHOOK] Payment metadata:', JSON.stringify(payment.metadata, null, 2));

    const { userMembershipId, phone, membershipPlanId } = payment.metadata || {};

    if (!userMembershipId) {
      console.error('[MEMBERSHIP-WEBHOOK] No userMembershipId found in payment metadata');
      return;
    }

    console.log('[MEMBERSHIP-WEBHOOK] Looking for membership:', userMembershipId);

    const membership = await UserMembership.findById(userMembershipId);

    if (!membership) {
      console.error('[MEMBERSHIP-WEBHOOK] Membership not found:', userMembershipId);
      return;
    }

    console.log('[MEMBERSHIP-WEBHOOK] Found membership:', {
      _id: membership._id,
      phone: membership.phone,
      status: membership.status,
      paymentStatus: membership.paymentStatus
    });

    if (membership.paymentStatus === 'SUCCESS') {
      console.log('[MEMBERSHIP-WEBHOOK] Membership payment already confirmed, skipping');
      return;
    }

    const normalizedPhone = phone ? phone.slice(-10) : membership.phone;
    const user = await User.findOne({ phone: normalizedPhone, isDeleted: false });

    await membership.confirmPayment(payment.paymentId, user?._id);

    console.log('[MEMBERSHIP-WEBHOOK] Membership payment confirmed');

    // A Doer checkout writes a MembershipRequest in the DOER queue alongside the
    // membership, so the admin panel can show who bought what. Close it out here.
    // Plain in-app membership purchases have no such record — this is a no-op then.
    const linkedRequest = await MembershipRequest.findOne({
      orderId: payment.orderId,
      isDeleted: false,
    });
    if (linkedRequest && linkedRequest.status !== 'COMPLETED') {
      await linkedRequest.markCompleted(payment.paymentId, membership._id);
      console.log(
        '[MEMBERSHIP-WEBHOOK] Linked',
        linkedRequest.requestType,
        'request marked COMPLETED:',
        linkedRequest._id
      );
    }

    const plan = await MembershipPlan.findById(membershipPlanId || membership.membershipPlanId);
    if (plan) {
      await plan.incrementPurchaseCount();
      console.log('[MEMBERSHIP-WEBHOOK] Plan purchase count incremented');
    }

    // Student referral: money has cleared, so the use is now real.
    await consumeReferralCode(payment);

    // Increment coupon usage if coupon was used
    if (payment.couponCode) {
      console.log('[MEMBERSHIP-WEBHOOK] ========== COUPON USAGE INCREMENT START ==========');
      console.log('[MEMBERSHIP-WEBHOOK] Coupon code used:', payment.couponCode);
      console.log('[MEMBERSHIP-WEBHOOK] Payment ID:', payment._id);
      console.log('[MEMBERSHIP-WEBHOOK] Order ID:', payment.orderId);
      console.log('[MEMBERSHIP-WEBHOOK] Phone:', payment.phone ? `***${payment.phone.slice(-4)}` : 'N/A');
      console.log('[MEMBERSHIP-WEBHOOK] Discount applied:', {
        originalAmount: payment.amount,
        discountAmount: payment.discountAmount,
        finalAmount: payment.finalAmount
      });

      const updatedCoupon = await Coupon.findOneAndUpdate(
        { code: payment.couponCode },
        { $inc: { usageCount: 1 } },
        { new: true }
      );

      if (updatedCoupon) {
        console.log('[MEMBERSHIP-WEBHOOK] ✓ Coupon usage incremented successfully');
        console.log('[MEMBERSHIP-WEBHOOK] Coupon stats after increment:', {
          code: updatedCoupon.code,
          usageCount: updatedCoupon.usageCount,
          maxUsageLimit: updatedCoupon.maxUsageLimit || 'Unlimited',
          remainingUses: updatedCoupon.maxUsageLimit ? updatedCoupon.maxUsageLimit - updatedCoupon.usageCount : 'Unlimited'
        });
      } else {
        console.log('[MEMBERSHIP-WEBHOOK] [WARNING] Coupon not found for increment:', payment.couponCode);
      }
      console.log('[MEMBERSHIP-WEBHOOK] ========== COUPON USAGE INCREMENT END ==========');
    } else {
      console.log('[MEMBERSHIP-WEBHOOK] No coupon was used in this purchase');
    }

    console.log('[MEMBERSHIP-WEBHOOK] Membership activation completed successfully');
  } catch (error) {
    console.error('[MEMBERSHIP-WEBHOOK] Error confirming membership payment:', error.message);
    console.error('[MEMBERSHIP-WEBHOOK] Stack:', error.stack);
  }
};

/**
 * Handle membership payment failure
 * Marks membership as failed
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handleMembershipFailure = async (payment) => {
  try {
    console.log('[MEMBERSHIP-WEBHOOK] Handling membership payment failure');

    const { userMembershipId } = payment.metadata || {};

    if (!userMembershipId) {
      console.log('[MEMBERSHIP-WEBHOOK] No userMembershipId found - skipping');
      return;
    }

    const membership = await UserMembership.findById(userMembershipId);

    if (!membership) {
      console.log('[MEMBERSHIP-WEBHOOK] Membership not found:', userMembershipId);
      return;
    }

    if (membership.status !== 'ACTIVE' || membership.paymentStatus !== 'PENDING') {
      console.log('[MEMBERSHIP-WEBHOOK] Membership not in pending state, skipping');
      return;
    }

    membership.paymentStatus = 'FAILED';
    membership.status = 'CANCELLED';
    membership.cancellationReason = 'Payment failed';
    await membership.save();

    console.log('[MEMBERSHIP-WEBHOOK] Membership marked as failed');
  } catch (error) {
    console.error('[MEMBERSHIP-WEBHOOK] Error handling membership failure:', error.message);
  }
};

/**
 * Handle membership refund
 * Marks membership as refunded and decrements plan purchase count
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handleMembershipRefund = async (payment) => {
  try {
    console.log('[MEMBERSHIP-REFUND] Starting membership refund');

    const { userMembershipId, membershipPlanId } = payment.metadata || {};

    if (!userMembershipId) {
      console.log('[MEMBERSHIP-REFUND] No userMembershipId found - skipping');
      return;
    }

    const membership = await UserMembership.findById(userMembershipId);

    if (!membership) {
      console.log('[MEMBERSHIP-REFUND] Membership not found:', userMembershipId);
      return;
    }

    await membership.markAsRefunded();

    console.log('[MEMBERSHIP-REFUND] Membership marked as refunded');

    const plan = await MembershipPlan.findById(membershipPlanId || membership.membershipPlanId);
    if (plan) {
      await plan.decrementPurchaseCount();
      console.log('[MEMBERSHIP-REFUND] Plan purchase count decremented');
    }

    // Give the student's referral use back — the sale was reversed.
    await releaseReferralCode(payment);

    // Decrement coupon usage if coupon was used
    if (payment.couponCode) {
      console.log('[MEMBERSHIP-REFUND] ========== COUPON USAGE DECREMENT START ==========');
      console.log('[MEMBERSHIP-REFUND] Coupon code to decrement:', payment.couponCode);
      console.log('[MEMBERSHIP-REFUND] Payment ID:', payment._id);
      console.log('[MEMBERSHIP-REFUND] Order ID:', payment.orderId);
      console.log('[MEMBERSHIP-REFUND] Refund context:', {
        originalAmount: payment.amount,
        discountAmount: payment.discountAmount,
        finalAmount: payment.finalAmount,
        refundReason: 'Membership refunded'
      });

      const updatedCoupon = await Coupon.findOneAndUpdate(
        { code: payment.couponCode },
        { $inc: { usageCount: -1 } },
        { new: true }
      );

      if (updatedCoupon) {
        console.log('[MEMBERSHIP-REFUND] ✓ Coupon usage decremented successfully');
        console.log('[MEMBERSHIP-REFUND] Coupon stats after decrement:', {
          code: updatedCoupon.code,
          usageCount: updatedCoupon.usageCount,
          maxUsageLimit: updatedCoupon.maxUsageLimit || 'Unlimited',
          remainingUses: updatedCoupon.maxUsageLimit ? updatedCoupon.maxUsageLimit - updatedCoupon.usageCount : 'Unlimited'
        });
      } else {
        console.log('[MEMBERSHIP-REFUND] [WARNING] Coupon not found for decrement:', payment.couponCode);
      }
      console.log('[MEMBERSHIP-REFUND] ========== COUPON USAGE DECREMENT END ==========');
    } else {
      console.log('[MEMBERSHIP-REFUND] No coupon was used in this purchase - no decrement needed');
    }

    console.log('[MEMBERSHIP-REFUND] Membership refund completed successfully');
  } catch (error) {
    console.error('[MEMBERSHIP-REFUND] Error handling membership refund:', error.message);
    console.error('[MEMBERSHIP-REFUND] Stack:', error.stack);
  }
};

/**
 * Confirm membership request payment
 * Creates UserMembership record and updates MembershipRequest status
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const confirmMembershipRequestPayment = async (payment) => {
  try {
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] ========== CONFIRM MEMBERSHIP REQUEST PAYMENT START ==========');
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Payment orderId:', payment.orderId);
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Payment metadata:', JSON.stringify(payment.metadata, null, 2));

    const { membershipRequestId, planId, phone, planName, durationInDays } = payment.metadata || {};

    // Try to find MembershipRequest by requestId in metadata or by orderId
    let request = null;

    if (membershipRequestId) {
      request = await MembershipRequest.findById(membershipRequestId);
    }

    if (!request) {
      // Try to find by orderId
      request = await MembershipRequest.findByOrderId(payment.orderId);
    }

    if (!request) {
      console.error('[MEMBERSHIP-REQUEST-WEBHOOK] MembershipRequest not found');
      console.error('[MEMBERSHIP-REQUEST-WEBHOOK] Tried requestId:', membershipRequestId, 'and orderId:', payment.orderId);
      return;
    }

    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Found request:', {
      _id: request._id,
      phone: request.phone,
      status: request.status
    });

    if (request.status === 'COMPLETED') {
      console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Request already completed, skipping');
      return;
    }

    if (request.status !== 'PAYMENT_SENT') {
      console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Request not in PAYMENT_SENT status, current:', request.status);
      return;
    }

    // Get the approved plan
    const plan = await MembershipPlan.findById(planId || request.approvedPlanId);

    if (!plan) {
      console.error('[MEMBERSHIP-REQUEST-WEBHOOK] Plan not found:', planId || request.approvedPlanId);
      return;
    }

    // Calculate dates
    const startDate = new Date();
    const isLifetime = plan.durationInDays === null || plan.durationInDays === 0;
    let endDate = null;

    if (!isLifetime) {
      endDate = new Date(startDate);
      endDate.setDate(endDate.getDate() + (plan.durationInDays || parseInt(durationInDays) || 30));
    }

    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Membership dates:', {
      startDate,
      endDate,
      isLifetime,
      durationInDays: plan.durationInDays
    });

    // Check for existing user
    const normalizedPhone = (phone || request.phone).slice(-10);
    const user = await User.findOne({ phone: normalizedPhone, isDeleted: false });

    // Generate order ID for UserMembership
    const membershipOrderId = `MRQ_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Create UserMembership record
    const userMembership = new UserMembership({
      phone: normalizedPhone,
      userId: user?._id || request.existingUserId,
      membershipPlanId: plan._id,
      orderId: membershipOrderId,
      purchaseMethod: 'WEBSITE',
      amountPaid: payment.finalAmount || payment.amount,
      startDate,
      endDate,
      isLifetime,
      status: 'ACTIVE',
      paymentStatus: 'SUCCESS',
      paymentId: payment.paymentId,
      // Carry the student's verified college onto the membership, so college
      // reports read straight off memberships.
      referralCodeId: request.referralCodeId || null,
      collegeId: request.collegeId || null,
      planSnapshot: {
        name: plan.name,
        description: plan.description,
        durationInDays: plan.durationInDays,
        perks: plan.perks,
        metadata: plan.metadata,
      },
      adminNotes: `Created from membership request ${request._id}`,
      createdBy: request.reviewedBy,
    });

    await userMembership.save();
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] UserMembership created:', userMembership._id);

    // Increment plan purchase count
    await plan.incrementPurchaseCount();
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Plan purchase count incremented');

    // Update MembershipRequest to COMPLETED
    await request.markCompleted(payment.paymentId, userMembership._id);
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] MembershipRequest marked as COMPLETED');

    // Student referral: money has cleared, so the use is now real.
    await consumeReferralCode(payment);

    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] ========== CONFIRM MEMBERSHIP REQUEST PAYMENT END ==========');
  } catch (error) {
    console.error('[MEMBERSHIP-REQUEST-WEBHOOK] Error confirming membership request payment:', error.message);
    console.error('[MEMBERSHIP-REQUEST-WEBHOOK] Stack:', error.stack);
  }
};

/**
 * Confirm feature request payment and create UserFeatureAccess records
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const confirmFeatureRequestPayment = async (payment) => {
  try {
    console.log('[FEATURE-REQUEST-WEBHOOK] ========== CONFIRM FEATURE REQUEST PAYMENT START ==========');
    console.log('[FEATURE-REQUEST-WEBHOOK] Payment orderId:', payment.orderId);
    console.log('[FEATURE-REQUEST-WEBHOOK] Payment metadata:', JSON.stringify(payment.metadata, null, 2));

    const { featureRequestId, features, phone, durationInDays } = payment.metadata || {};

    // Try to find FeatureRequest by requestId in metadata or by orderId
    let request = null;

    if (featureRequestId) {
      request = await FeatureRequest.findById(featureRequestId);
    }

    if (!request) {
      // Try to find by orderId
      request = await FeatureRequest.findByOrderId(payment.orderId);
    }

    if (!request) {
      console.error('[FEATURE-REQUEST-WEBHOOK] FeatureRequest not found');
      console.error('[FEATURE-REQUEST-WEBHOOK] Tried requestId:', featureRequestId, 'and orderId:', payment.orderId);
      return;
    }

    console.log('[FEATURE-REQUEST-WEBHOOK] Found request:', {
      _id: request._id,
      phone: request.phone,
      status: request.status
    });

    if (request.status === 'COMPLETED') {
      console.log('[FEATURE-REQUEST-WEBHOOK] Request already completed, skipping');
      return;
    }

    if (request.status !== 'PAYMENT_SENT') {
      console.log('[FEATURE-REQUEST-WEBHOOK] Request not in PAYMENT_SENT status, current:', request.status);
      return;
    }

    // Determine features to grant (from metadata or from request)
    const featuresToGrant = features
      ? (typeof features === 'string' ? features.split(',') : features)
      : request.approvedFeatures;

    if (!featuresToGrant || featuresToGrant.length === 0) {
      console.error('[FEATURE-REQUEST-WEBHOOK] No features to grant');
      return;
    }

    console.log('[FEATURE-REQUEST-WEBHOOK] Features to grant:', featuresToGrant);

    // Calculate dates
    const startDate = new Date();
    const duration = request.durationInDays !== null ? request.durationInDays : (parseInt(durationInDays) || 30);
    const isLifetime = duration === null || duration === 0;
    let endDate = null;

    if (!isLifetime) {
      endDate = new Date(startDate);
      endDate.setDate(endDate.getDate() + duration);
    }

    console.log('[FEATURE-REQUEST-WEBHOOK] Access dates:', {
      startDate,
      endDate,
      isLifetime,
      durationInDays: duration
    });

    // Check for existing user
    const normalizedPhone = (phone || request.phone).slice(-10);
    const user = await User.findOne({ phone: normalizedPhone, isDeleted: false });

    // Create UserFeatureAccess records for each feature
    const userFeatureAccessIds = [];
    const amountPerFeature = (payment.finalAmount || payment.amount) / featuresToGrant.length;

    for (const featureKey of featuresToGrant) {
      // Generate unique order ID for each feature access record
      const featureOrderId = `FRA_${featureKey}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

      // Get pricing info if available
      const pricing = await FeaturePricing.findByFeatureKey(featureKey);

      const userFeatureAccess = new UserFeatureAccess({
        phone: normalizedPhone,
        userId: user?._id || request.existingUserId,
        featureKey: featureKey.toUpperCase(),
        source: 'FEATURE_REQUEST',
        featureRequestId: request._id,
        featurePricingId: pricing?._id || null,
        orderId: featureOrderId,
        paymentId: payment.paymentId,
        amountPaid: Math.round(amountPerFeature * 100) / 100,
        startDate,
        endDate,
        isLifetime,
        status: 'ACTIVE',
        paymentStatus: 'SUCCESS',
        pricingSnapshot: pricing ? {
          name: pricing.name,
          description: pricing.description,
          durationInDays: pricing.durationInDays,
          originalPrice: pricing.price,
          perks: pricing.perks,
        } : null,
        adminNotes: `Created from feature request ${request._id}`,
        createdBy: request.reviewedBy,
      });

      await userFeatureAccess.save();
      userFeatureAccessIds.push(userFeatureAccess._id);

      console.log('[FEATURE-REQUEST-WEBHOOK] UserFeatureAccess created:', {
        _id: userFeatureAccess._id,
        featureKey: userFeatureAccess.featureKey,
        orderId: userFeatureAccess.orderId
      });

      // Increment pricing purchase count if available
      if (pricing) {
        await pricing.incrementPurchaseCount();
        console.log('[FEATURE-REQUEST-WEBHOOK] Pricing purchase count incremented for:', featureKey);
      }
    }

    // Update FeatureRequest to COMPLETED
    await request.markCompleted(payment.paymentId, userFeatureAccessIds);
    console.log('[FEATURE-REQUEST-WEBHOOK] FeatureRequest marked as COMPLETED');

    // Increment coupon usage if coupon was used
    if (payment.couponCode) {
      await Coupon.findOneAndUpdate(
        { code: payment.couponCode },
        { $inc: { usageCount: 1 } }
      );
      console.log('[FEATURE-REQUEST-WEBHOOK] Coupon usage incremented:', payment.couponCode);
    }

    console.log('[FEATURE-REQUEST-WEBHOOK] ========== CONFIRM FEATURE REQUEST PAYMENT END ==========');
  } catch (error) {
    console.error('[FEATURE-REQUEST-WEBHOOK] Error confirming feature request payment:', error.message);
    console.error('[FEATURE-REQUEST-WEBHOOK] Stack:', error.stack);
  }
};

/**
 * Handle membership request payment failure
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handleMembershipRequestFailure = async (payment) => {
  try {
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Handling membership request payment failure');

    const { membershipRequestId } = payment.metadata || {};

    let request = null;

    if (membershipRequestId) {
      request = await MembershipRequest.findById(membershipRequestId);
    }

    if (!request) {
      request = await MembershipRequest.findByOrderId(payment.orderId);
    }

    if (!request) {
      console.log('[MEMBERSHIP-REQUEST-WEBHOOK] MembershipRequest not found - skipping');
      return;
    }

    // We don't change the status - admin can resend the link or the user can retry
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Payment failed for request:', request._id);
    console.log('[MEMBERSHIP-REQUEST-WEBHOOK] Request remains in PAYMENT_SENT status for retry');

  } catch (error) {
    console.error('[MEMBERSHIP-REQUEST-WEBHOOK] Error handling failure:', error.message);
  }
};

/**
 * Confirm service payment and create subscriptions
 * Updates ServiceOrder status and creates UserServiceSubscription records
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const confirmServicePayment = async (payment) => {
  try {
    console.log('[SERVICE-WEBHOOK] ========== CONFIRM SERVICE PAYMENT START ==========');
    console.log('[SERVICE-WEBHOOK] Payment orderId:', payment.orderId);
    console.log('[SERVICE-WEBHOOK] Payment metadata:', JSON.stringify(payment.metadata, null, 2));

    const { serviceOrderId } = payment.metadata || {};

    // Try to find by orderId in notes (reference_id)
    let serviceOrder = null;
    if (serviceOrderId) {
      serviceOrder = await ServiceOrder.findById(serviceOrderId);
    }

    if (!serviceOrder) {
      // Try to find by orderId
      serviceOrder = await ServiceOrder.findOne({ orderId: payment.orderId });
    }

    if (!serviceOrder) {
      console.error('[SERVICE-WEBHOOK] FAILED: ServiceOrder not found for payment:', payment.orderId);
      return;
    }

    console.log('[SERVICE-WEBHOOK] Found ServiceOrder:', {
      _id: serviceOrder._id,
      orderId: serviceOrder.orderId,
      phone: serviceOrder.phone,
      status: serviceOrder.status,
      services: serviceOrder.services.length
    });

    if (serviceOrder.status === 'SUCCESS') {
      console.log('[SERVICE-WEBHOOK] ServiceOrder already marked as successful, skipping');
      return;
    }

    // Update service order to SUCCESS
    await serviceOrder.markAsSuccess(payment.paymentId);
    console.log('[SERVICE-WEBHOOK] ServiceOrder marked as SUCCESS');

    // Check if user exists
    const normalizedPhone = serviceOrder.phone.slice(-10);
    let user = await User.findOne({ phone: normalizedPhone, isDeleted: false });

    // Create user if doesn't exist
    if (!user) {
      console.log('[SERVICE-WEBHOOK] User not found, creating new user for phone:', normalizedPhone);
      const bcryptModule = await import('bcryptjs');
      const salt = await bcryptModule.default.genSalt(10);
      const hashedPassword = await bcryptModule.default.hash(normalizedPhone, salt);

      user = new User({
        name: serviceOrder.customerName || 'Customer',
        phone: normalizedPhone,
        password: hashedPassword
      });

      await user.save();
      console.log('[SERVICE-WEBHOOK] New user created:', user._id);

      // Update service order with userId
      serviceOrder.userId = user._id;
      serviceOrder.userExists = true;
      await serviceOrder.save();
    }

    // Create subscriptions for each service
    console.log('[SERVICE-WEBHOOK] Creating subscriptions for', serviceOrder.services.length, 'service(s)');

    for (const serviceItem of serviceOrder.services) {
      try {
        // Calculate end date if duration is specified
        let endDate = null;
        if (serviceItem.durationInDays) {
          endDate = new Date();
          endDate.setDate(endDate.getDate() + serviceItem.durationInDays);
        }

        // Create subscription
        const subscription = new UserServiceSubscription({
          phone: normalizedPhone,
          userId: user._id,
          serviceId: serviceItem.serviceId,
          serviceOrderId: serviceOrder._id,
          status: 'ACTIVE',
          startDate: new Date(),
          endDate,
          amountPaid: serviceItem.price,
          durationInDays: serviceItem.durationInDays,
          activatedAt: new Date()
        });

        await subscription.save();

        console.log('[SERVICE-WEBHOOK] Subscription created:', {
          subscriptionId: subscription._id,
          serviceId: serviceItem.serviceId,
          serviceName: serviceItem.serviceName
        });

        // Increment service subscription count
        const service = await Service.findById(serviceItem.serviceId);
        if (service) {
          await service.incrementSubscriptionCount();
          console.log('[SERVICE-WEBHOOK] Service subscription count incremented:', service.name);
        }

      } catch (subError) {
        console.error('[SERVICE-WEBHOOK] Error creating subscription for service:', serviceItem.serviceName, subError.message);
        // Continue with other services even if one fails
      }
    }

    // Increment coupon usage if coupon was used
    if (payment.couponCode) {
      console.log('[SERVICE-WEBHOOK] ========== COUPON USAGE INCREMENT START ==========');
      console.log('[SERVICE-WEBHOOK] Coupon code used:', payment.couponCode);
      console.log('[SERVICE-WEBHOOK] Payment ID:', payment._id);
      console.log('[SERVICE-WEBHOOK] Order ID:', payment.orderId);
      console.log('[SERVICE-WEBHOOK] Phone:', payment.phone ? `***${payment.phone.slice(-4)}` : 'N/A');
      console.log('[SERVICE-WEBHOOK] Discount applied:', {
        originalAmount: payment.amount,
        discountAmount: payment.discountAmount,
        finalAmount: payment.finalAmount
      });

      const updatedCoupon = await Coupon.findOneAndUpdate(
        { code: payment.couponCode },
        { $inc: { usageCount: 1 } },
        { new: true }
      );

      if (updatedCoupon) {
        console.log('[SERVICE-WEBHOOK] Coupon usage incremented successfully');
        console.log('[SERVICE-WEBHOOK] Coupon stats after increment:', {
          code: updatedCoupon.code,
          usageCount: updatedCoupon.usageCount,
          maxUsageLimit: updatedCoupon.maxUsageLimit || 'Unlimited',
          remainingUses: updatedCoupon.maxUsageLimit ? updatedCoupon.maxUsageLimit - updatedCoupon.usageCount : 'Unlimited'
        });
      } else {
        console.log('[SERVICE-WEBHOOK] [WARNING] Coupon not found for increment:', payment.couponCode);
      }
      console.log('[SERVICE-WEBHOOK] ========== COUPON USAGE INCREMENT END ==========');
    } else {
      console.log('[SERVICE-WEBHOOK] No coupon was used in this purchase');
    }

    console.log('[SERVICE-WEBHOOK] ========== CONFIRM SERVICE PAYMENT END ==========');

  } catch (error) {
    console.error('[SERVICE-WEBHOOK] EXCEPTION in confirmServicePayment:', error.message);
    console.error('[SERVICE-WEBHOOK] Stack:', error.stack);
    // Don't throw - webhook should still succeed
  }
};

/**
 * Handle service payment failure
 * Marks ServiceOrder as failed
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handleServiceFailure = async (payment) => {
  try {
    console.log('[SERVICE-WEBHOOK] Handling service payment failure for payment:', payment.orderId);

    const { serviceOrderId } = payment.metadata || {};

    let serviceOrder = null;
    if (serviceOrderId) {
      serviceOrder = await ServiceOrder.findById(serviceOrderId);
    }

    if (!serviceOrder) {
      serviceOrder = await ServiceOrder.findOne({ orderId: payment.orderId });
    }

    if (!serviceOrder) {
      console.log('[SERVICE-WEBHOOK] ServiceOrder not found - skipping failure handling');
      return;
    }

    if (serviceOrder.status !== 'PENDING') {
      console.log('[SERVICE-WEBHOOK] ServiceOrder not pending, skipping:', serviceOrder.status);
      return;
    }

    await serviceOrder.markAsFailed(payment.failureReason || 'Payment failed');

    console.log('[SERVICE-WEBHOOK] ServiceOrder marked as FAILED:', serviceOrder.orderId);

  } catch (error) {
    console.error('[SERVICE-WEBHOOK] Error handling service failure:', error.message);
    // Don't throw - webhook should still succeed
  }
};

/**
 * Handle service refund
 * Marks subscriptions as refunded and decrements service counts
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handleServiceRefund = async (payment) => {
  try {
    console.log('[SERVICE-REFUND] Starting service refund for payment:', payment.orderId);

    const { serviceOrderId } = payment.metadata || {};

    let serviceOrder = null;
    if (serviceOrderId) {
      serviceOrder = await ServiceOrder.findById(serviceOrderId);
    }

    if (!serviceOrder) {
      serviceOrder = await ServiceOrder.findOne({ orderId: payment.orderId });
    }

    if (!serviceOrder) {
      console.log('[SERVICE-REFUND] ServiceOrder not found - skipping refund handling');
      return;
    }

    // Find all subscriptions for this order
    const subscriptions = await UserServiceSubscription.find({
      serviceOrderId: serviceOrder._id
    });

    console.log('[SERVICE-REFUND] Found', subscriptions.length, 'subscription(s) to refund');

    for (const subscription of subscriptions) {
      try {
        await subscription.markAsRefunded();

        // Decrement service active subscription count
        const service = await Service.findById(subscription.serviceId);
        if (service) {
          await service.decrementActiveSubscriptionCount();
        }

        console.log('[SERVICE-REFUND] Subscription refunded:', subscription._id);
      } catch (refundError) {
        console.error('[SERVICE-REFUND] Error refunding subscription:', refundError.message);
      }
    }

    console.log('[SERVICE-REFUND] Service refund completed');

  } catch (error) {
    console.error('[SERVICE-REFUND] Error handling service refund:', error.message);
    // Don't throw - webhook should still succeed
  }
};

/**
 * Update related entities after successful payment
 * Routes to appropriate handler based on payment type
 *
 * @param {Object} payment - Payment document from database
 * @param {string} [payment.couponCode] - Coupon code used (if any)
 *
 * @returns {Promise<void>}
 * @private
 */
const updateRelatedEntities = async (payment) => {
  console.log('[UPDATE-ENTITIES] ========== START ==========');
  console.log('[UPDATE-ENTITIES] Payment ID:', payment._id);
  console.log('[UPDATE-ENTITIES] Payment orderId:', payment.orderId);
  console.log('[UPDATE-ENTITIES] Payment type:', payment.type);
  console.log('[UPDATE-ENTITIES] Payment status:', payment.status);

  // Log customer details if present
  logCustomerDetails(payment);

  // Route to appropriate handler based on payment type
  if (payment.type === 'SESSION') {
    console.log('[UPDATE-ENTITIES] Detected SESSION type payment, calling confirmSessionBooking...');
    await confirmSessionBooking(payment);
    console.log('[UPDATE-ENTITIES] Session payment processed');
    console.log('[UPDATE-ENTITIES] ========== END ==========');
    return;
  }

  if (payment.type === 'MEMBERSHIP') {
    console.log('[UPDATE-ENTITIES] Detected MEMBERSHIP type payment, calling confirmMembershipPayment...');
    await confirmMembershipPayment(payment);
    console.log('[UPDATE-ENTITIES] Membership payment processed');
    console.log('[UPDATE-ENTITIES] ========== END ==========');
    return;
  }

  if (payment.type === 'MEMBERSHIP_REQUEST') {
    console.log('[UPDATE-ENTITIES] Detected MEMBERSHIP_REQUEST type payment, calling confirmMembershipRequestPayment...');
    await confirmMembershipRequestPayment(payment);
    console.log('[UPDATE-ENTITIES] Membership request payment processed');
    console.log('[UPDATE-ENTITIES] ========== END ==========');
    return;
  }

  if (payment.type === 'FEATURE_REQUEST') {
    console.log('[UPDATE-ENTITIES] Detected FEATURE_REQUEST type payment, calling confirmFeatureRequestPayment...');
    await confirmFeatureRequestPayment(payment);
    console.log('[UPDATE-ENTITIES] Feature request payment processed');
    console.log('[UPDATE-ENTITIES] ========== END ==========');
    return;
  }

  if (payment.type === 'SERVICE') {
    console.log('[UPDATE-ENTITIES] Detected SERVICE type payment, calling confirmServicePayment...');
    await confirmServicePayment(payment);
    console.log('[UPDATE-ENTITIES] Service payment processed');
    console.log('[UPDATE-ENTITIES] ========== END ==========');
    return;
  }

  console.log('[UPDATE-ENTITIES] Detected EVENT type payment (default flow)');
  // Default: EVENT type - existing flow
  // Create users and event enrollment
  const enrollmentData = await createEventEnrollment(payment);

  // Send enrollment confirmation emails if enrollment was created successfully
  if (enrollmentData) {
    const { enrollment, buyerUser, otherUsers, event } = enrollmentData;
    await sendEnrollmentEmails(payment, enrollment, buyerUser, otherUsers, event);
  }

  // If this payment came from an approved invite-only EventRequest, close the
  // loop: flip it to COMPLETED and record the enrollment/ticket it produced.
  if (payment.metadata?.eventRequestId) {
    try {
      await EventRequest.findByIdAndUpdate(payment.metadata.eventRequestId, {
        status: 'COMPLETED',
        enrollmentId: enrollmentData?.enrollment?._id || null,
      });
      console.log('[UPDATE-ENTITIES] EventRequest marked COMPLETED:', payment.metadata.eventRequestId);
    } catch (eventRequestError) {
      console.error('[UPDATE-ENTITIES] Failed to update EventRequest:', eventRequestError.message);
      // Don't fail the webhook — the ticket is already created and sent.
    }
  }

  // Send voucher QR codes if voucher was used
  await sendVoucherQRs(payment);

  // Increment coupon usage if coupon was used
  if (payment.couponCode) {
    await Coupon.findOneAndUpdate(
      { code: payment.couponCode },
      { $inc: { usageCount: 1 } }
    );
    console.log(`✓ Coupon usage incremented: ${payment.couponCode}`);
  }

  console.log('✓ Payment processed. Users, enrollment, and emails sent successfully.');
  console.log('[UPDATE-ENTITIES] ========== END ==========');
};

/**
 * Handle enrollment refund
 * Marks all tickets as REFUNDED and reverses event ticket counts
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handleEnrollmentRefund = async (payment) => {
  try {
    console.log('[REFUND] Starting enrollment refund for payment:', payment.orderId);

    // Find enrollment by orderId
    const enrollment = await EventEnrollment.findOne({ orderId: payment.orderId });

    if (!enrollment) {
      console.warn('[REFUND] No enrollment found for order:', payment.orderId);
      return;
    }

    console.log('[REFUND] Found enrollment:', {
      enrollmentId: enrollment._id,
      userId: enrollment.userId,
      eventId: enrollment.eventId,
      ticketCount: enrollment.ticketCount
    });

    // Mark all tickets as REFUNDED
    const ticketsMap = enrollment.tickets;
    for (const [phone, ticketData] of ticketsMap.entries()) {
      ticketsMap.set(phone, {
        ...ticketData,
        status: 'REFUNDED',
        cancelledAt: new Date(),
        cancellationReason: 'Payment refunded'
      });
    }

    enrollment.tickets = ticketsMap;
    await enrollment.save();

    console.log('[REFUND] All tickets marked as REFUNDED');

    // Release booked seats for refunded enrollment
    if (payment.eventId) {
      const event = await Event.findById(payment.eventId);

      if (event?.hasSeatArrangement) {
        try {
          // Release all seats for this enrollment
          for (const [phone, ticketData] of enrollment.tickets.entries()) {
            if (ticketData.assignedSeat) {
              await cancelSeatBooking({
                enrollmentId: enrollment._id,
                phone,
              });
            }
          }
          console.log('[REFUND] Seats released for refunded enrollment:', enrollment._id);
        } catch (seatError) {
          console.error('[REFUND] Seat release on refund error:', seatError.message);
        }
      }

      if (event) {
        event.ticketsSold = Math.max(0, (event.ticketsSold || 0) - enrollment.ticketCount);

        // Increment availableSeats if it exists
        if (event.availableSeats != null) {
          event.availableSeats = event.availableSeats + enrollment.ticketCount;
        }

        await event.save();

        console.log('[REFUND] Event ticket counts reversed:', {
          eventId: event._id,
          ticketsSold: event.ticketsSold,
          availableSeats: event.availableSeats
        });
      }
    }

  } catch (error) {
    console.error('[REFUND] Error handling enrollment refund:', error);
    // Don't throw error - webhook should still succeed
  }
};

/**
 * Reverse related entity updates after refund
 * Routes to appropriate handler based on payment type
 *
 * @param {Object} payment - Payment document from database
 * @param {string} [payment.couponCode] - Coupon code used (if any)
 *
 * @returns {Promise<void>}
 * @private
 */
const reverseRelatedEntities = async (payment) => {
  // Log customer details if present
  logCustomerDetails(payment);

  // Route to appropriate handler based on payment type
  if (payment.type === 'SESSION') {
    await handleSessionRefund(payment);
    console.log('✓ Session refund processed successfully.');
    return;
  }

  if (payment.type === 'MEMBERSHIP') {
    await handleMembershipRefund(payment);
    console.log('✓ Membership refund processed successfully.');
    return;
  }

  if (payment.type === 'SERVICE') {
    await handleServiceRefund(payment);
    console.log('✓ Service refund processed successfully.');
    return;
  }

  // Default: EVENT type - existing flow
  // Handle enrollment refund
  await handleEnrollmentRefund(payment);

  // Release voucher claim if voucher was used
  await releaseVoucherClaim(payment);

  // Decrement coupon usage if coupon was used
  if (payment.couponCode) {
    await Coupon.findOneAndUpdate(
      { code: payment.couponCode },
      { $inc: { usageCount: -1 } }
    );
    console.log(`✓ Coupon usage decremented: ${payment.couponCode}`);
  }

  console.log('✓ Refund processed. Enrollment cancelled and ticket counts reversed.');
};

/**
 * Handle payment failure by type
 * Routes to type-specific failure handlers
 *
 * @param {Object} payment - Payment document from database
 *
 * @returns {Promise<void>}
 * @private
 */
const handlePaymentFailureByType = async (payment) => {
  if (payment.type === 'SESSION') {
    await cancelSessionBooking(payment);
  } else if (payment.type === 'MEMBERSHIP') {
    await handleMembershipFailure(payment);
  } else if (payment.type === 'SERVICE') {
    await handleServiceFailure(payment);
  }
  // For EVENT type, voucher release is already handled in releaseVoucherClaim
};

export default {
  handleWebhook
};
