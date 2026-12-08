// The README quickstart with the smallest machine size and a status check.
// A machine that fails to start throws MachineFailedError from create.
// It creates one machine and deletes it at the end (`await using`).
//
//   npm ci && npm run build:examples
//   MEADOW_API_KEY=mdw_... node dist-examples/examples/quickstart.js

import Meadow from "meadow-node";

const client = new Meadow(); // reads MEADOW_API_KEY, and MEADOW_BASE_URL when set

await using machine = await client.machines.create({
  name: "my-first-machine",
  image: "python:3.12-slim",
  resources: { cpu: 1, memory_mb: 1024 }, // the smallest size; the default is 2 CPU and 4096 MB
  timeout_seconds: 600,
  wait: true,
});
// With wait: true a failed machine throws; one still creating when the wait ends is polled here.
if (machine.status !== "running") await machine.waitRunning();
console.log("machine", machine.id, "running on", machine.provider);

const result = await machine.exec("python --version && echo hello from the machine");
console.log("exit code", result.exit_code);
console.log(result.stdout);

await machine.uploadFile("/tmp/hello.txt", "hello from my machine\n");
const file = await machine.downloadFile("/tmp/hello.txt");
console.log(new TextDecoder().decode(file));
// The machine is deleted when this module ends, because of `await using`.
