import { PrismaClient as GeneratedPrismaClient } from "../../app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { env } from "../env";

// The client with its default type arguments, the same instantiation
// Prisma.TransactionClient omits from. InstanceType<typeof PrismaClient>
// would give the constructor's constraints (InternalArgs) instead, and
// passing the client to a helper typed Prisma.TransactionClient would then
// compare every model delegate structurally, past TypeScript's depth limit
// (TS2321) depending on the order the build checks files in.
type DBPrismaClient = GeneratedPrismaClient;

declare global {
  // eslint-disable-next-line no-var
  var __prisma: DBPrismaClient | undefined;
}

// allowExitOnIdle: idle pooled connections do not keep a script or test process alive
// for the pool's idle timeout (10 s) after its work is done. Servers stay up anyway.
export const prisma: DBPrismaClient =
  globalThis.__prisma ??
  new GeneratedPrismaClient({
    adapter: new PrismaPg(new Pool({ connectionString: env.DATABASE_URL, allowExitOnIdle: true })),
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__prisma = prisma;
}
