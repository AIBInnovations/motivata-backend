import crypto from 'crypto';
import User from '../../schema/User.schema.js';
import otpConfig from '../../config/otp.config.js';
import responseUtil from '../../utils/response.util.js';
import { generateTokens } from '../../utils/jwt.util.js';
import { deriveAchievements } from '../../utils/achievements.util.js';
import { sendWidgetOtp, verifyWidgetOtp, OtpProviderError } from '../../utils/msg91.util.js';
import {
  signOtpChallenge,
  readOtpChallenge,
  signRegistrationToken,
  readRegistrationToken,
} from '../../utils/otpToken.util.js';
import { register, restoreDeletedUserData } from './user.auth.controller.js';

const GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

const handleFailure = (res, label, error) => {
  console.error(`[${label}]`, error.message);
  if (error instanceof OtpProviderError) {
    return responseUtil.serviceUnavailable(res, 'OTP service is not available right now. Please try again in a minute.');
  }
  return responseUtil.internalError(res, 'Something went wrong. Please try again.');
};

export const requireLegacyLogin = (req, res, next) => {
  if (otpConfig.legacyPasswordLoginEnabled) return next();
  return responseUtil.custom(
    res,
    426,
    'Please update the Motivata app to log in.',
    null,
    'APP_UPDATE_REQUIRED'
  );
};

export const loadOtpChallenge = (req, res, next) => {
  try {
    const challenge = readOtpChallenge(req.body.challenge);
    if (!challenge) {
      return responseUtil.badRequest(res, 'This OTP has expired. Please request a new one.', 'OTP_EXPIRED');
    }
    req.otpChallenge = challenge;
    return next();
  } catch (error) {
    return handleFailure(res, 'OTP-CHALLENGE', error);
  }
};

export const sendOtp = async (req, res) => {
  try {
    const { phone } = req.body;
    const reqId = await sendWidgetOtp(phone);
    return responseUtil.success(res, 'OTP sent successfully', {
      challenge: signOtpChallenge({ phone, reqId }),
    });
  } catch (error) {
    return handleFailure(res, 'OTP-SEND', error);
  }
};

export const verifyOtp = async (req, res) => {
  try {
    const { phone, reqId } = req.otpChallenge;

    if (!(await verifyWidgetOtp(reqId, req.body.otp))) {
      return responseUtil.badRequest(res, 'Invalid OTP. Please try again.', 'OTP_INVALID');
    }

    const user = await User.findOne({ phone }).setOptions({ includeDeleted: true });
    const isExpiredAccount =
      user?.isDeleted && Date.now() - new Date(user.deletedAt).getTime() > GRACE_PERIOD_MS;

    if (!user || isExpiredAccount) {
      return responseUtil.success(res, 'Phone verified. Please complete your profile.', {
        isNewUser: true,
        registrationToken: signRegistrationToken({ phone }),
      });
    }

    if (user.isDeleted) {
      user.isDeleted = false;
      user.deletedAt = null;
      user.fcmTokens = [];
      await restoreDeletedUserData(user._id, 'OTP-LOGIN');
    }

    const tokens = generateTokens({
      id: user._id.toString(),
      email: user.email,
      phone: user.phone,
      userType: 'user',
    });

    user.refreshToken = tokens.refreshToken;
    user.lastLogin = new Date();
    await user.save({ validateBeforeSave: false });

    const userData = user.toObject();
    delete userData.password;
    delete userData.refreshToken;
    delete userData.isDeleted;
    delete userData.deletedAt;
    userData.achievements = deriveAchievements(userData);

    return responseUtil.success(res, 'Login successful', {
      isNewUser: false,
      user: userData,
      tokens,
    });
  } catch (error) {
    return handleFailure(res, 'OTP-VERIFY', error);
  }
};

export const registerWithOtp = async (req, res) => {
  try {
    const { registrationToken, name, email } = req.body;
    const verified = readRegistrationToken(registrationToken);

    if (!verified) {
      return responseUtil.badRequest(res, 'Phone verification has expired. Please log in again.', 'OTP_EXPIRED');
    }

    req.phoneVerified = true;
    req.body = {
      name,
      email,
      phone: verified.phone,
      password: crypto.randomBytes(32).toString('hex'),
    };
    return await register(req, res);
  } catch (error) {
    return handleFailure(res, 'OTP-REGISTER', error);
  }
};
