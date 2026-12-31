#!/usr/bin/env node
// Starts Deployable's server: the readable code in server/, one file for each file of server/src in the repository.
// server/vendor/ holds the npm packages it uses (THIRD_PARTY_NOTICES.md names them and their versions).
import("./server/plugin.mjs").catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
