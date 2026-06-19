import { spawn } from 'node:child_process';

import type { CommandResult } from '../types';
import { ensurePathExists } from './files';

const projectRoot = process.cwd();

export function runCommand(
  command: string,
  args: string[],
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.once('error', (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });

    child.once('close', (code) => {
      if (settled) {
        return;
      }

      settled = true;

      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      const details = [stderr.trim(), stdout.trim()].filter(Boolean).join('\n');
      reject(new Error(`Exit code ${code}${details ? `\n${details}` : ''}`));
    });
  });
}

export async function verifyCommand(
  commandPath: string,
  args: string[],
  label: string,
): Promise<void> {
  await ensurePathExists(commandPath, label);
  await runCommand(commandPath, args).catch((error) => {
    throw new Error(`${label} is not runnable: ${String(error)}`);
  });
}
