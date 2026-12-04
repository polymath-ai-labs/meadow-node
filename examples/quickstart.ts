// The README quickstart with the smallest sandbox size and a status check.
// A sandbox that fails to start throws SandboxFailedError from create.
// It creates one sandbox and deletes it at the end (`await using`).
//
//   npm ci && npm run build:examples
//   MEADOW_API_KEY=mdw_... node dist-examples/examples/quickstart.js

import Meadow from "meadow-node";

const client = new Meadow(); // reads MEADOW_API_KEY, and MEADOW_BASE_URL when set

await using sandbox = await client.sandboxes.create({
  name: "my-first-sandbox",
  image: "python:3.12-slim",
  resources: { cpu: 1, memory_mb: 1024 }, // the smallest size; the default is 2 CPU and 4096 MB
  timeout_seconds: 600,
  wait: true,
});
// With wait: true a failed sandbox throws; one still creating when the wait ends is polled here.
if (sandbox.status !== "running") await sandbox.waitRunning();
console.log("sandbox", sandbox.id, "running on", sandbox.provider);

// check: true throws ExecError when the command exits with a code other than 0.
const result = await sandbox.exec("python --version && echo hello from the sandbox", { check: true });
console.log("exit code", result.exit_code);
console.log(result.stdout);

await sandbox.files.write("/tmp/hello.txt", "hello from my machine\n");
console.log(await sandbox.files.readText("/tmp/hello.txt"));
console.log("size", (await sandbox.files.read("/tmp/hello.txt")).byteLength, "bytes");
// The sandbox is deleted when this module ends, because of `await using`.
