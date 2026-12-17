import axios from "axios";
import otpConfig from "../config/otp.config.js";

const BASE_URL = "https://control.msg91.com/api/v5/widget";

export class OtpProviderError extends Error {}

const callWidget = async (path, body) => {
  if (!otpConfig.isConfigured) {
    throw new OtpProviderError("MSG91_WIDGET_ID or MSG91_TOKEN_AUTH is not set");
  }

  let response;
  try {
    response = await axios.post(
      `${BASE_URL}${path}`,
      {
        widgetId: otpConfig.widgetId,
        tokenAuth: otpConfig.tokenAuth,
        ...body,
      },
      { timeout: 10000, validateStatus: () => true }
    );
  } catch (error) {
    throw new OtpProviderError(`MSG91 request failed: ${error.code || "unknown"}`);
  }

  if (response.status >= 500 || !response.data || typeof response.data !== "object") {
    throw new OtpProviderError(`MSG91 returned HTTP ${response.status}`);
  }

  return response.data;
};

export const sendWidgetOtp = async (phone) => {
  const data = await callWidget("/sendOtpMobile", { identifier: `91${phone}` });

  if (data.type !== "success" || typeof data.message !== "string" || !data.message) {
    throw new OtpProviderError(`MSG91 did not send the OTP: ${data.message || "no reason given"}`);
  }

  return data.message;
};

export const verifyWidgetOtp = async (reqId, otp) => {
  const data = await callWidget("/verifyOtp", { reqId, otp });
  return data.type === "success";
};
