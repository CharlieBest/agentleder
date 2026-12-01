import { defineConfig } from "prisma/config";
import { resolveDbUrl } from "./src/paths";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: { url: resolveDbUrl() },
});
