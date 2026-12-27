#!/usr/bin/env node
/**
 * Guard the deployment workflow's inline shell and JavaScript.
 *
 * GitHub executes each literal `run: |` block through bash. An apostrophe in a
 * JavaScript comment can therefore terminate a `node -e '...'` command and make
 * a deployment fail before its health probe runs. Keep this check next to the
 * workflow so a quoting regression is caught by CI, not production.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowPath = path.join(root, '.github', 'workflows', 'deploy.yml');

function indentation(line) {
  return line.length - line.trimStart().length;
}

/** Extract literal YAML run blocks without needing a YAML dependency. */
function literalRunBlocks(lines) {
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!/^\s*run: \|\s*$/.test(line)) continue;
    const parentIndent = indentation(line);
    const content = [];
    let end = index + 1;
    while (end < lines.length) {
      const candidate = lines[end];
      if (candidate.trim() !== '' && indentation(candidate) <= parentIndent) break;
      content.push(candidate);
      end += 1;
    }
    const contentIndents = content.filter((item) => item.trim() !== '').map(indentation);
    const contentIndent =
      contentIndents.length > 0 ? Math.min(...contentIndents) : parentIndent + 2;
    const script = content
      .map((item) => (item.length >= contentIndent ? item.slice(contentIndent) : ''))
      .join('\n');
    let name = '';
    for (let previous = index - 1; previous >= 0; previous -= 1) {
      const match = lines[previous].match(/^\s*- name:\s*(.+?)\s*$/);
      if (match) {
        name = match[1];
        break;
      }
    }
    blocks.push({ name, line: index + 1, script: `${script}\n` });
    index = end - 1;
  }
  return blocks;
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

async function main() {
  const source = await readFile(workflowPath, 'utf8');
  const blocks = literalRunBlocks(source.split(/\r?\n/));
  if (blocks.length === 0) throw new Error('No literal run blocks found in deploy.yml');

  const temporary = await mkdtemp(path.join(tmpdir(), 'bsdc-deploy-workflow-'));
  try {
    for (const [index, block] of blocks.entries()) {
      const shellPath = path.join(temporary, `run-${index + 1}.sh`);
      await writeFile(shellPath, block.script);
      const syntax = run('bash', ['-n', shellPath]);
      if (syntax.status !== 0) {
        throw new Error(
          `deploy.yml:${block.line} (${block.name || 'unnamed step'}) is not valid bash: ${syntax.stderr.trim()}`,
        );
      }
    }

    const health = blocks.find((block) => block.name === 'Verify push-worker health');
    if (!health) throw new Error('Verify push-worker health step is missing');
    const match = health.script.match(/node -e '\n([\s\S]*?)\n'\s*$/);
    if (!match) throw new Error('Could not extract the health-check JavaScript');
    const javascriptPath = path.join(temporary, 'push-worker-health.mjs');
    await writeFile(javascriptPath, `${match[1]}\n`);
    const javascript = run(process.execPath, ['--check', javascriptPath]);
    if (javascript.status !== 0) {
      throw new Error(`Health-check JavaScript is invalid: ${javascript.stderr.trim()}`);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }

  console.log(
    `deploy workflow shell guards: PASS (${blocks.length} run blocks; health JavaScript valid)`,
  );
}

main().catch((error) => {
  console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
