// Lists every running sandbox with `for await`, then the images one page at
// a time. It creates nothing.
//
//   npm ci && npm run build:examples
//   MEADOW_API_KEY=mdw_... node dist-examples/examples/pagination.js

import Meadow from "meadow-node";

const client = new Meadow();

// Every running sandbox, fetching pages of 50 as needed.
for await (const sandbox of client.sandboxes.list({ status: "running", limit: 50 })) {
  console.log(sandbox.id, sandbox.name ?? "", sandbox.provider);
}

// One page at a time.
let page = await client.images.list({ limit: 20 });
for (;;) {
  for (const image of page.data) console.log(image.id, image.status);
  if (!page.hasNextPage()) break;
  page = await page.getNextPage();
}
