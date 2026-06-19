import { mkdir } from 'node:fs/promises';

import {
  isFasterWhisperConfigured,
  isLocalWhisperConfigured,
  isLocalTranscriptionConfigured,
  isOpenAiConfigured,
  isWhisperVadReady,
} from './config';
import type { AppConfig } from './types';
import { runCommand, verifyCommand } from './utils/command';
import {
  cleanupExpiredTempFiles,
  ensurePathExists,
} from './utils/files';

export async function prepareRuntime(config: AppConfig): Promise<void> {
  await mkdir(config.tempDir, { recursive: true });

  const hasOpenAi = isOpenAiConfigured(config);
  const hasLocalWhisper = isLocalWhisperConfigured(config);

  if (config.transcriptionBackend === 'openai' && !hasOpenAi) {
    throw new Error('TRANSCRIBE_BACKEND=openai requires OPENAI_API_KEY.');
  }

  if (config.transcriptionBackend === 'local' && !hasLocalWhisper) {
    if (!isLocalTranscriptionConfigured(config)) {
      throw new Error(
        'TRANSCRIBE_BACKEND=local requires faster-whisper or whisper.cpp local runtime to be configured.',
      );
    }
  }

  if (!hasOpenAi && !isLocalTranscriptionConfigured(config)) {
    throw new Error(
      'No transcription backend is configured. Add OPENAI_API_KEY or configure faster-whisper/whisper.cpp local runtime.',
    );
  }

  if (config.ffmpegPath) {
    await verifyCommand(config.ffmpegPath!, ['-version'], 'ffmpeg');
  }

  if (isFasterWhisperConfigured(config)) {
    await runCommand(config.fasterWhisperPythonCommand, ['-V']).catch((error) => {
      throw new Error(`faster-whisper Python runtime is not runnable: ${String(error)}`);
    });
    await runCommand(config.fasterWhisperPythonCommand, [
      '-c',
      'import faster_whisper; print("ok")',
    ]).catch((error) => {
      throw new Error(
        `faster-whisper Python package is not installed or broken: ${String(error)}`,
      );
    });

    if (config.fasterWhisperCacheDir) {
      await ensurePathExists(config.fasterWhisperCacheDir, 'faster-whisper cache dir').catch(
        async () => {
          // Allow the cache directory to be created lazily by the worker.
        },
      );
    }
  }

  if (hasLocalWhisper) {
    await verifyCommand(config.whisperCliPath!, ['--help'], 'whisper-cli');
    await ensurePathExists(config.whisperModelPath!, 'Whisper model');

    if (isWhisperVadReady(config)) {
      await ensurePathExists(config.whisperVadModelPath!, 'Whisper VAD model');
    }
  }

  await cleanupExpiredTempFiles(config.tempDir, config.tempTtlMs);
}
