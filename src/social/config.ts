export const socialApiBaseUrl = String(
  import.meta.env.VITE_SOCIAL_API_URL || "",
)
  .trim()
  .replace(/\/$/, "");
export const socialApiConfigured = Boolean(socialApiBaseUrl);
