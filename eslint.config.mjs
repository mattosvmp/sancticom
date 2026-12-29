import js from "@eslint/js";
import nextVitals from "eslint-config-next/core-web-vitals";
import prettier from "eslint-config-prettier";
import jest from "eslint-plugin-jest";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores([".next/", "next-env.d.ts", "public/guia-*/"]),
  js.configs.recommended,
  jest.configs["flat/recommended"],
  ...nextVitals,
  prettier,
]);
