import { Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import ws from "ws";
import * as schema from "@shared/schema";

neonConfig.webSocketConstructor = ws;

export const databaseConfigured = Boolean(process.env.DATABASE_URL);

function missingDatabase(): never {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

if (!databaseConfigured) {
  console.warn("DATABASE_URL is not set. Signup ZIP lookup is using local preview data.");
}

export const pool = databaseConfigured
  ? new Pool({ connectionString: process.env.DATABASE_URL })
  : null;

const connectedDb = databaseConfigured && pool
  ? drizzle({ client: pool, schema })
  : null;

export const db = connectedDb ?? new Proxy({} as NonNullable<typeof connectedDb>, {
  get() {
    return missingDatabase;
  },
});
