import "server-only";
import pino from "pino";

const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "*.notes",
    "*.birth_date_raw",
    "*.death_date_raw",
    "*.email",
  ],
  base: {
    env: process.env.NODE_ENV,
    app: "familytree-web",
  },
});

export default logger;
