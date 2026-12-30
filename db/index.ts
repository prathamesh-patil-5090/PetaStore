import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";

import * as schema from "./schema";

function getDatabaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set.");
  }
  return url;
}

export function getDb() {
  if (typeof window !== "undefined") {
    throw new Error("The Neon database client can only run on the server.");
  }

  const sql = neon(getDatabaseUrl());
  return drizzle({ client: sql, schema });
}

export type Database = ReturnType<typeof getDb>;
export * from "./schema";
