import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "./generated/prisma/client";
import { resolveDbPath } from "./paths";

const globalForPrisma = globalThis as unknown as { __agentledgerPrisma?: PrismaClient };

/** Single shared Prisma client (proxy and web both use this, so they read/write the same file). */
export function getDb(): PrismaClient {
  if (!globalForPrisma.__agentledgerPrisma) {
    const adapter = new PrismaBetterSqlite3({ url: resolveDbPath() });
    globalForPrisma.__agentledgerPrisma = new PrismaClient({ adapter });
  }
  return globalForPrisma.__agentledgerPrisma;
}

export type { ApiRequest, Session, FileTouch, SessionEvent, SessionCommit, Settings } from "./generated/prisma/client";
