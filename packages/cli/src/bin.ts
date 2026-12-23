const parts = process.versions.node.split('.').map(Number);
const major = parts[0] ?? 0;
const minor = parts[1] ?? 0;

if (major < 22 || (major === 22 && minor < 5)) {
  console.error(
    `Error: llm-eval-hub requires Node.js >= 22.5.0 (built-in node:sqlite). Current version: v${process.versions.node}.\nPlease upgrade Node.js (recommended: Node 24 LTS).`,
  );
  process.exit(1);
}

await import('./cli-main.js');
