const read = (name) => (process.env[name] || "").trim();

const otpConfig = {
  get widgetId() {
    return read("MSG91_WIDGET_ID");
  },
  get tokenAuth() {
    return read("MSG91_TOKEN_AUTH");
  },
  get isConfigured() {
    return Boolean(this.widgetId && this.tokenAuth);
  },
  get legacyPasswordLoginEnabled() {
    return read("LEGACY_PASSWORD_LOGIN").toLowerCase() !== "false";
  },
};

export default otpConfig;
