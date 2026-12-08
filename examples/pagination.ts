// Lists every running machine with `for await`, then the images one page at
// a time. It creates nothing.
//
//   npm ci && npm run build:examples
//   MEADOW_API_KEY=mdw_... node dist-examples/examples/pagination.js

import Meadow from "meadow-node";

const client = new Meadow();

// Every running machine, fetching pages of 50 as needed.
for await (const machine of client.machines.list({ status: "running", limit: 50 })) {
  console.log(machine.id, machine.name ?? "", machine.provider);
}

// One page at a time.
let page = await client.images.list({ limit: 20 });
for (;;) {
  for (const image of page.data) console.log(image.id, image.status);
  if (!page.hasNextPage()) break;
  page = await page.getNextPage();
}
