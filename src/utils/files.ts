import { constants as fsConstants } from 'node:fs';
import { access, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';

export async function ensurePathExists(
  targetPath: string,
  label: string,
): Promise<void> {
  await access(targetPath, fsConstants.R_OK).catch(() => {
    throw new Error(`${label} not found: ${targetPath}`);
  });
}

export async function cleanupExpiredTempFiles(
  tempDir: string,
  maxAgeMs: number,
): Promise<void> {
  const entries = await readdir(tempDir, { withFileTypes: true });
  const now = Date.now();

  await Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const entryPath = path.join(tempDir, entry.name);
        const entryStat = await stat(entryPath).catch(() => null);

        if (!entryStat) {
          return;
        }

        if (now - entryStat.mtimeMs > maxAgeMs) {
          await rm(entryPath, { force: true });
        }
      }),
  );
}

export async function safeDeleteFiles(pathsToDelete: string[]): Promise<void> {
  await Promise.all(
    pathsToDelete.map(async (targetPath) => {
      await rm(targetPath, { force: true }).catch(() => undefined);
    }),
  );
}

export function getFileExtension(
  fileName: string | undefined,
  fallback: string,
): string {
  const ext = path.extname(fileName ?? '').trim().toLowerCase();
  return ext || fallback;
}

export function getMimeType(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case '.ogg':
    case '.oga':
      return 'audio/ogg';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.m4a':
    case '.mp4':
      return 'audio/mp4';
    case '.aac':
      return 'audio/aac';
    case '.flac':
      return 'audio/flac';
    case '.webm':
      return 'audio/webm';
    default:
      return 'application/octet-stream';
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let index = 0;

  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }

  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`;
}
