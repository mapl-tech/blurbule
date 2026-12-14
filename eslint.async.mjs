// A check for the move to PostgreSQL, where every database call returns a promise: run with
//   npx eslint -c eslint.async.mjs src
// It finds calls whose result nobody waits for, promises used as true/false, and promises put into text.
import tseslint from "typescript-eslint";

export default tseslint.config({
  files: ["src/**/*.{ts,tsx}"],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
  },
  plugins: { "@typescript-eslint": tseslint.plugin },
  linterOptions: { reportUnusedDisableDirectives: "off" },
  rules: {
    "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
    "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: false, checksConditionals: true, checksSpreads: true }],
    "@typescript-eslint/await-thenable": "error",
    "@typescript-eslint/restrict-template-expressions": [
      "error",
      { allowAny: true, allowBoolean: true, allowNullish: true, allowNumber: true, allowRegExp: true, allowNever: true },
    ],
  },
});
