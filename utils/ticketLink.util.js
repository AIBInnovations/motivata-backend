const DEFAULT_HOST = "https://motivata.synquic.com";

export const ticketLinkHost = () =>
  (process.env.TICKET_LINK_BASE_URL || "").trim().replace(/\/+$/, "") || DEFAULT_HOST;
