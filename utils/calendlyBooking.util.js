import axios from "axios";
import Session from "../schema/Session.schema.js";

const DEFAULT_SESSION_MINUTES = 60;
const MIN_BOOKING_NOTICE_MS = 5 * 60 * 1000;
const EVENT_URI_PATTERN = /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+$/;
const INVITEE_URI_PATTERN = /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]+\/invitees\/[A-Za-z0-9-]+$/;

const lastSegment = (uri) =>
  String(uri || "")
    .split("?")[0]
    .replace(/\/+$/, "")
    .split("/")
    .pop() || "";

export const sameCalendlyInvitee = (a, b) => {
  const left = lastSegment(a);
  return !!left && left === lastSegment(b);
};

export const calendlyJoinUrl = (location) => {
  if (!location || typeof location !== "object") return null;
  for (const candidate of [location.join_url, location.location]) {
    if (typeof candidate === "string" && /^https:\/\/\S+$/i.test(candidate.trim())) {
      return candidate.trim().slice(0, 1000);
    }
  }
  return null;
};

export const calendlyInviteeUuid = (uri) => lastSegment(uri);

export const fetchCalendlyInviteeDetails = async (inviteeUuidOrUri) => {
  const pat = process.env.CALENDLY_PAT;
  const inviteeUuid = lastSegment(inviteeUuidOrUri);
  if (!pat || !inviteeUuid) return null;
  const inviteeUrl = INVITEE_URI_PATTERN.test(inviteeUuidOrUri)
    ? inviteeUuidOrUri
    : `https://api.calendly.com/event_invitees/${encodeURIComponent(inviteeUuid)}`;
  try {
    const { data } = await axios.get(inviteeUrl, {
      headers: { Authorization: `Bearer ${pat}` },
      timeout: 5000,
    });
    const invitee = data?.resource;
    const eventUri = invitee?.event;
    if (!EVENT_URI_PATTERN.test(eventUri || "")) return null;
    const { data: eventData } = await axios.get(eventUri, {
      headers: { Authorization: `Bearer ${pat}` },
      timeout: 5000,
    });
    const event = eventData?.resource;
    if (!event?.start_time) return null;
    return {
      startTime: new Date(event.start_time),
      inviteeUri: invitee.uri || `https://api.calendly.com/event_invitees/${inviteeUuid}`,
      oldInviteeUri: invitee.old_invitee || null,
      joinUrl: calendlyJoinUrl(event.location),
    };
  } catch (err) {
    console.warn("[CALENDLY] Could not fetch invitee details:", err.message);
    return null;
  }
};

export const resolveCalendlySchedule = async ({ inviteeUri, clientTime, now = new Date() }) => {
  const details = inviteeUri ? await fetchCalendlyInviteeDetails(inviteeUri) : null;
  if (details) return { ...details, verified: true };

  const startTime = clientTime ? new Date(clientTime) : null;
  if (!startTime || Number.isNaN(startTime.getTime())) return null;
  if (startTime.getTime() - now.getTime() < MIN_BOOKING_NOTICE_MS) return null;

  return { startTime, inviteeUri: inviteeUri || undefined, oldInviteeUri: null, joinUrl: null, verified: false };
};

export const sessionMinutesFor = async (booking) => {
  if (!booking?.sessionId) return DEFAULT_SESSION_MINUTES;
  const populated = booking.sessionId?.duration;
  if (Number(populated) > 0) return Number(populated);
  const session = await Session.findById(booking.sessionId?._id || booking.sessionId)
    .select("duration")
    .lean();
  return Number(session?.duration) > 0 ? Number(session.duration) : DEFAULT_SESSION_MINUTES;
};

export const isMissedBooking = (booking, sessionMinutes, now = new Date()) => {
  if (!booking || booking.status !== "scheduled" || !booking.scheduledSlot) return false;
  const minutes = Number(sessionMinutes) > 0 ? Number(sessionMinutes) : DEFAULT_SESSION_MINUTES;
  const endsAt = new Date(booking.scheduledSlot).getTime() + minutes * 60 * 1000;
  return endsAt < now.getTime();
};

export const scheduleDecision = (
  booking,
  { startTime, inviteeUri, oldInviteeUri, sessionMinutes, now = new Date() }
) => {
  if (!booking) return { allowed: false, reason: "NOT_FOUND" };
  if (booking.status === "completed") return { allowed: false, reason: "COMPLETED" };
  if (booking.status !== "scheduled" || !booking.scheduledSlot) {
    return { allowed: true, reason: "NOT_SCHEDULED" };
  }
  if (inviteeUri && sameCalendlyInvitee(inviteeUri, booking.calendlyEventUri)) {
    return { allowed: true, reason: "SAME_INVITEE" };
  }
  if (oldInviteeUri && sameCalendlyInvitee(oldInviteeUri, booking.calendlyEventUri)) {
    return { allowed: true, reason: "RESCHEDULED" };
  }
  if (booking.calendlyCanceledAt) {
    return { allowed: true, reason: "OLD_SLOT_CANCELED" };
  }
  if (isMissedBooking(booking, sessionMinutes, now)) {
    const start = startTime ? new Date(startTime) : null;
    if (start && !Number.isNaN(start.getTime()) && start > new Date(booking.scheduledSlot)) {
      return { allowed: true, reason: "MISSED" };
    }
    return { allowed: false, reason: "NOT_LATER_THAN_MISSED_SLOT" };
  }
  return { allowed: false, reason: "UPCOMING" };
};

export const applyCalendlySchedule = (booking, { startTime, inviteeUri, joinUrl }) => {
  const inviteeChanged = !!inviteeUri && !sameCalendlyInvitee(inviteeUri, booking.calendlyEventUri);
  booking.status = "scheduled";
  booking.scheduledSlot = new Date(startTime);
  if (inviteeUri) booking.calendlyEventUri = inviteeUri;
  if (joinUrl) booking.joinUrl = joinUrl;
  else if (inviteeChanged) booking.joinUrl = undefined;
  booking.calendlyCanceledAt = undefined;
  return booking;
};

export const scheduleBookingFromCalendly = async (booking, details) => {
  const sessionMinutes = await sessionMinutesFor(booking);
  const decision = scheduleDecision(booking, { ...details, sessionMinutes });
  if (!decision.allowed) return decision;
  applyCalendlySchedule(booking, details);
  await booking.save();
  return decision;
};

const inviteeIsActive = (invitee) => String(invitee?.status || "active").toLowerCase() !== "canceled";

export const syncBookingsWithCalendlyEvents = async ({
  unscheduled = [],
  scheduled = [],
  userIdByEmail = new Map(),
  events = [],
  fetchInvitees,
  logPrefix = "[CALENDLY-SYNC]",
}) => {
  const SessionBooking = (await import("../schema/SessionBooking.schema.js")).default;
  const unscheduledById = new Map(unscheduled.map((b) => [b._id.toString(), b]));
  const unscheduledByUserId = new Map(unscheduled.map((b) => [b.userId.toString(), b]));
  const scheduledById = new Map(scheduled.map((b) => [b._id.toString(), b]));
  const firstMatch = new Map();
  const scheduledCandidates = new Map();

  for (const event of events) {
    if (unscheduledById.size === 0 && scheduledById.size === 0) break;
    let invitees;
    try {
      invitees = await fetchInvitees(event.uri);
    } catch (err) {
      console.warn(`${logPrefix} Could not fetch invitees for ${event.uri}:`, err.message);
      continue;
    }
    const details = {
      startTime: new Date(event.start_time),
      joinUrl: calendlyJoinUrl(event.location),
    };

    for (const invitee of invitees) {
      if (!inviteeIsActive(invitee)) continue;
      const utmContent = invitee.tracking?.utm_content;
      const candidate = {
        ...details,
        inviteeUri: invitee.uri,
        oldInviteeUri: invitee.old_invitee || null,
      };

      if (utmContent && scheduledById.has(utmContent)) {
        const list = scheduledCandidates.get(utmContent) || [];
        list.push(candidate);
        scheduledCandidates.set(utmContent, list);
        continue;
      }

      let bookingId = null;
      if (utmContent && unscheduledById.has(utmContent)) {
        bookingId = utmContent;
      } else {
        const email = invitee.email?.toLowerCase();
        const uid = email ? userIdByEmail.get(email) : null;
        if (uid && unscheduledByUserId.has(uid)) {
          bookingId = unscheduledByUserId.get(uid)._id.toString();
        }
      }
      if (!bookingId || firstMatch.has(bookingId)) continue;
      firstMatch.set(bookingId, { ...candidate, match: utmContent === bookingId ? "utm_content" : "email" });
      unscheduledById.delete(bookingId);
      unscheduledByUserId.forEach((b, uid) => {
        if (b._id.toString() === bookingId) unscheduledByUserId.delete(uid);
      });
    }
  }

  const outcomes = [];

  for (const [bookingId, candidate] of firstMatch) {
    const update = {
      status: "scheduled",
      scheduledSlot: candidate.startTime,
      ...(candidate.inviteeUri && { calendlyEventUri: candidate.inviteeUri }),
      ...(candidate.joinUrl && { joinUrl: candidate.joinUrl }),
    };
    const updated = await SessionBooking.findOneAndUpdate(
      { _id: bookingId, status: { $ne: "completed" } },
      update,
      { new: true }
    );
    if (updated) {
      console.log(`${logPrefix} ✓ Booking ${bookingId} → scheduled at ${candidate.startTime.toISOString()} (match: ${candidate.match})`);
      outcomes.push({ bookingId, reason: "NOT_SCHEDULED", updated: true });
    }
  }

  for (const [bookingId, candidates] of scheduledCandidates) {
    const booking = await SessionBooking.findById(bookingId);
    if (!booking) continue;
    const others = candidates
      .filter((c) => !sameCalendlyInvitee(c.inviteeUri, booking.calendlyEventUri))
      .sort((a, b) => b.startTime - a.startTime);
    const same = candidates.find((c) => sameCalendlyInvitee(c.inviteeUri, booking.calendlyEventUri));
    const pick =
      others.find((c) => c.oldInviteeUri && sameCalendlyInvitee(c.oldInviteeUri, booking.calendlyEventUri)) ||
      others[0] ||
      same;
    if (!pick) continue;
    if (pick === same && (!pick.joinUrl || pick.joinUrl === booking.joinUrl)) continue;
    const decision = await scheduleBookingFromCalendly(booking, pick);
    outcomes.push({ bookingId, reason: decision.reason, updated: decision.allowed });
    if (decision.allowed) {
      console.log(`${logPrefix} ✓ Booking ${bookingId} → ${decision.reason} at ${pick.startTime.toISOString()}`);
    }
  }

  return outcomes;
};
