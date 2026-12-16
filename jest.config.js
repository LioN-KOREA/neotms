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
    '^(\\.{1,2}/.*)\\.js$': '$1'
    //
    // The console's "@/..." alias is DELIBERATELY NOT MAPPED here (2026-12-16).
    //
    // Mapping it is one line and it was tried. What it buys is that a test may import a client
    // module written with the alias; what it costs is that jest and the deploy gate stop agreeing.
    // `tsconfig.app.json` includes `test/**`, so `npm run build` - the check `cdk deploy` runs -
    // follows a test's imports into the client and fails on an alias it has no `paths` for. With
    // the mapper, that break is invisible to every command anybody runs while working: the tests
    // pass, the console builds, and only the deploy typecheck says TS2307.
    //
    // Leaving it unmapped makes jest fail in the same place, for the same reason, at the moment the
    // import is written. A client module meant to be imported by a test uses relative paths, which
    // is what `archiveActions.ts` and `poInvoiceGroups.ts` do and why.
  },
  setupFilesAfterEnv: ['aws-cdk-lib/testhelpers/jest-autoclean'],
};
