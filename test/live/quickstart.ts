/**
 * The README's quickstart code: the first `ts` block under `## Quickstart`.
 * The live contract test runs it; `test/readme.test.ts` checks it offline.
 */
export function quickstart(readme: string): string {
  const section = readme.split(/^## Quickstart$/m)[1];
  if (section === undefined) throw new Error("README.md has no ## Quickstart section");
  const match = /```ts\n([\s\S]*?)```/.exec(section);
  if (match?.[1] === undefined) throw new Error("the Quickstart section has no ts code block");
  return match[1];
}
