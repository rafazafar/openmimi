import parser from "@typescript-eslint/parser";
const noRouteSql = {
  selector: "Program:has(NewExpression[callee.name='Hono']) CallExpression[callee.property.name='prepare']",
  message: "Move SQL to a repository.",
};
export default [
  { ignores: ["**/dist/**", "**/*.d.ts", "**/node_modules/**"] },
  {
    files: ["**/*.{ts,tsx,mjs}"],
    languageOptions: { parser },
    rules: {
      "no-debugger": "error",
      "no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
      "no-unsafe-finally": "error",
      "no-constant-binary-expression": "error",
    },
  },
  {
    files: ["shared/**/*.ts", "worker/**/*.ts", "src/**/model/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["react", "react/*", "react-dom", "react-dom/*"] }],
    },
  },
  {
    files: ["worker/**/*.ts"],
    rules: {
      "no-restricted-syntax": ["error", noRouteSql],
    },
  },
  {
    files: ["src/recorders/**/*.{ts,tsx}", "shared/recorders/**/*.ts", "worker/recorders/**/*.ts"],
    ignores: ["worker/recorders/hooks.ts", "shared/recorders/providers/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "BinaryExpression:matches([left.name='provider'],[left.property.name='provider'])[right.type='Literal']",
          message: "Use the provider manifest for recorder options.",
        },
        noRouteSql,
      ],
    },
  },
];
