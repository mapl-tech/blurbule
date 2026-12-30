import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // A leading underscore marks a value that's unused on purpose: a server action's previous state, or a field
    // left out of an object with a rest spread.
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Third-party runtimes served as they come: MediaPipe's face landmarker and the speech model's ONNX runtime.
    "public/mediapipe/**",
    "public/speech/**",
    // The iPhone app's copy of the same face landmarker (its own reader's scripts beside it are still checked), and what
    // Swift's builds put out.
    "ios/Sources/BlurbuleUI/FaceReader/mediapipe/**",
    "ios/Sources/BlurbuleUI/FaceReader/vision_bundle.mjs",
    "ios/.build/**",
  ]),
]);

export default eslintConfig;
