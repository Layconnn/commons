import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // A union of two Prisma clients makes TypeScript compare their full
    // generic types at every call; as the schema grows that passes its
    // depth limit (TS2321). PrismaClient is assignable to
    // Prisma.TransactionClient, so take that one type instead.
    files: ["server/**/*.ts", "lib/**/*.ts"],
    rules: {
      "no-restricted-syntax": ["error",
        { selector: "TSUnionType:has(> TSTypeQuery[exprName.name=\"prisma\"])", message: "Use Prisma.TransactionClient alone; a client union hits TS2321 as the schema grows." },
        { selector: "TSUnionType:has(> TSTypeReference[typeName.name=\"PrismaClient\"])", message: "Use Prisma.TransactionClient alone; a client union hits TS2321 as the schema grows." },
      ],
    },
  },
  {
    // Intelligence (H6 TDD, Design overview): every model call goes through
    // runAi in server/ai/, so no feature calls the AI SDK directly.
    files: ["**/*.{ts,tsx,mjs}"],
    ignores: ["server/ai/**"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "ai", message: "Call the model through runAi (server/ai/run.ts)." }],
        patterns: [
          { group: ["@ai-sdk/*"], message: "Call the model through runAi (server/ai/run.ts)." },
          { group: ["ai/*", "!ai/test"], message: "Call the model through runAi (server/ai/run.ts)." },
        ],
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
