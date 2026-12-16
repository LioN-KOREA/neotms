module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.test.ts'],
  transform: {
    '^.+\\.tsx?$': ['@swc/jest']
  },
  // The source imports siblings as `./Thing.js`, which is what Node's ESM resolver needs and what
  // the bundler expects. Jest resolves from the filesystem, where only `./Thing.ts` exists, so the
  // extension is stripped here. Without this every test fails with "Cannot find module ... .js",
  // which reads like a missing file rather than a resolver mismatch.
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    // The console's own alias. Declared in frontend/vite.config.ts and frontend/tsconfig.app.json,
    // where every client module imports as "@/...". Without it a test may only import the client
    // modules that happen to use relative paths, which silently decides WHICH frontend rules can be
    // tested - the ones worth testing (money, grouping, who may be billed) are exactly the ones
    // that import from "@/apis" and "@/shared".
    '^@/(.*)$': '<rootDir>/frontend/src/$1'
  },
  setupFilesAfterEnv: ['aws-cdk-lib/testhelpers/jest-autoclean'],
};
