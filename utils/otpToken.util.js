import crypto from "crypto";
import jwt from "jsonwebtoken";

const keyFor = (purpose) => {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) {
    throw new Error("JWT_ACCESS_SECRET is not set. Refusing to sign or verify an OTP token.");
  }
  return crypto.createHmac("sha256", secret).update(`motivata:${purpose}`).digest("hex");
};

const sign = (purpose, payload, expiresIn) =>
  jwt.sign(payload, keyFor(purpose), { algorithm: "HS256", expiresIn });

const verify = (purpose, token) => {
  const key = keyFor(purpose);
  try {
    return jwt.verify(token, key, { algorithms: ["HS256"] });
  } catch {
    return null;
  }
};

export const signOtpChallenge = ({ phone, reqId }) =>
  sign("otp-challenge", { phone, reqId }, "10m");

export const readOtpChallenge = (token) => verify("otp-challenge", token);

export const signRegistrationToken = ({ phone }) =>
  sign("otp-registration", { phone }, "30m");

export const readRegistrationToken = (token) => verify("otp-registration", token);
