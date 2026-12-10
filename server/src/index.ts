import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app";
import { purgeExpiredSessions } from "./auth/purge";

const DEFAULT_PORT = 3000;
const port = Number(process.env.PORT ?? DEFAULT_PORT);
const prisma = new PrismaClient();

createApp(prisma).listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});

// H-04: purge at start and hourly. Only here, never in createApp, so tests run no background timer.
const PURGE_INTERVAL_MS = 60 * 60 * 1000;
const purge = () =>
  purgeExpiredSessions(prisma).catch((err) => console.error("Session cleanup failed", err));
void purge();
setInterval(purge, PURGE_INTERVAL_MS).unref();
