import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Migration'lar pooler'dan değil doğrudan bağlantıdan çalışmalı
    url: process.env["DIRECT_URL"] ?? process.env["DATABASE_URL"],
  },
});
