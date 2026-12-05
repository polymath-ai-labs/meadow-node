// Streams a command's output as it is written, and reports a broken stream.
// Then runs a failing command with output callbacks and check: true.
// It creates one sandbox and deletes it at the end (`await using`).
//
//   npm ci && npm run build:examples
//   MEADOW_API_KEY=mdw_... node dist-examples/examples/stream-exec.js

import Meadow, { ExecError, ExecStreamError } from "meadow-node";

const client = new Meadow();

await using sandbox = await client.sandboxes.create({
  name: "stream-example",
  image: "python:3.12-slim",
  timeout_seconds: 600,
  wait: true,
});

const stream = await sandbox.execStream("for i in 1 2 3; do echo line $i; sleep 1; done; echo done >&2", {
  timeout_seconds: 60,
});
try {
  for await (const event of stream) {
    if (event.event === "stdout") process.stdout.write(event.data);
    else if (event.event === "stderr") process.stderr.write(event.data);
    else console.log("exit code", event.exit_code, event.timed_out ? "(timed out)" : "");
  }
} catch (err) {
  if (err instanceof ExecStreamError) console.error("stream broke:", err.message, err.requestID);
  else throw err;
}

// The same with callbacks: wait() reads the stream to the end, and check: true
// throws ExecError, with the exit code and the output, when the command fails.
const checked = await sandbox.execStream("echo checking; exit 3", {
  onStdout: (text) => process.stdout.write(text),
  onStderr: (text) => process.stderr.write(text),
  check: true,
});
try {
  await checked.wait();
} catch (err) {
  if (err instanceof ExecError) console.error("the command failed with exit code", err.exitCode);
  else throw err;
}
