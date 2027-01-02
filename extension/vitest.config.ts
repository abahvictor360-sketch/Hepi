import { defineConfig } from "vitest/config";
export default defineConfig({ define: { __HEPI_TEST__: "true", __HEPI_PLAN_KEY__: JSON.stringify(""), __HEPI_PLAN_URL__: JSON.stringify("") }, test: { environment: "jsdom", include: ["tests/unit/**/*.test.ts"] } });
