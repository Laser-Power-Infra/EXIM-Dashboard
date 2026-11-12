const IST = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** "12 Nov 2026, 15:40 IST" */
export const formatIst = (d: Date): string => `${IST.format(d)} IST`;
