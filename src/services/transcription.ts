import path from 'node:path';
import { stat } from 'node:fs/promises';
import { Telegraf } from 'telegraf';

import {
  isFasterWhisperConfigured,
  isLocalWhisperConfigured,
  resolvePrimaryBackend,
} from '../config';
import type { AppConfig, TranscriptBundle } from '../types';
import { formatBytes, safeDeleteFiles } from '../utils/files';
import { transcribeWithFasterWhisper } from './faster-whisper';
import { transcribeWithOpenAi } from './openai';
import { downloadTelegramFile } from './telegram';
import { convertAudioToWav, runLocalWhisper } from './whisper';

export function logJob(jobId: string, messageText: string): void {
  console.log(`[${jobId}] ${messageText}`);
}

function canUseWhisperSourceDirectly(sourcePath: string): boolean {
  return /\.(flac|mp3|wav)$/i.test(sourcePath);
}

function shouldPreferPreparedInput(
  config: AppConfig,
  sourceInputPath: string,
): boolean {
  if (config.audioPreprocessEnabled) {
    return true;
  }

  if (/\.ogg$/i.test(sourceInputPath)) {
    return true;
  }

  return !canUseWhisperSourceDirectly(sourceInputPath);
}

async function getLocalWhisperInputPath(
  config: AppConfig,
  sourceInputPath: string,
  sourceWavPath: string,
  jobId: string,
): Promise<string> {
  if (!shouldPreferPreparedInput(config, sourceInputPath)) {
    return sourceInputPath;
  }

  await convertAudioToWav(config, sourceInputPath, sourceWavPath);
  logJob(jobId, `prepared ${sourceWavPath}`);
  return sourceWavPath;
}

function getCompactLength(text: string): number {
  return text.replace(/\s+/g, ' ').trim().length;
}

function isTranscriptSuspiciouslyShort(
  audioDurationSeconds: number | undefined,
  text: string,
): boolean {
  if (!audioDurationSeconds || audioDurationSeconds < 20) {
    return false;
  }

  return getCompactLength(text) < Math.max(120, audioDurationSeconds * 6);
}

async function runLocalWhisperWithRetries(
  config: AppConfig,
  inputPath: string,
  jobId: string,
  audioDurationSeconds: number | undefined,
  label: string,
): Promise<string> {
  let text = await runLocalWhisper(config, inputPath);

  logJob(jobId, `${label} transcript length ${getCompactLength(text)}`);

  if (
    config.whisperUseVad &&
    config.whisperVadModelPath &&
    isTranscriptSuspiciouslyShort(audioDurationSeconds, text)
  ) {
    logJob(jobId, `${label} looks too short, retrying without VAD`);
    text = await runLocalWhisper(config, inputPath, { useVad: false });
    logJob(jobId, `${label} no-VAD transcript length ${getCompactLength(text)}`);
  }

  return text;
}

async function transcribeWithLocalFlow(
  config: AppConfig,
  sourceInputPath: string,
  sourceWavPath: string,
  jobId: string,
  audioDurationSeconds?: number,
): Promise<TranscriptBundle> {
  const primaryInputPath = await getLocalWhisperInputPath(
    config,
    sourceInputPath,
    sourceWavPath,
    jobId,
  );
  let text: string;

  if (config.localTranscriptionEngine === 'faster-whisper') {
    try {
      if (!isFasterWhisperConfigured(config)) {
        throw new Error('faster-whisper local runtime is not configured.');
      }

      text = await transcribeWithFasterWhisper(config, primaryInputPath);
      logJob(jobId, `faster-whisper transcript length ${getCompactLength(text)}`);
    } catch (error) {
      if (!isLocalWhisperConfigured(config)) {
        throw error;
      }

      logJob(
        jobId,
        `faster-whisper failed, falling back to whisper.cpp: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      text = await runLocalWhisperWithRetries(
        config,
        primaryInputPath,
        jobId,
        audioDurationSeconds,
        'whisper.cpp fallback',
      );
    }
  } else {
    const primaryLabel =
      primaryInputPath === sourceInputPath ? 'direct' : 'prepared';

    try {
      text = await runLocalWhisperWithRetries(
        config,
        primaryInputPath,
        jobId,
        audioDurationSeconds,
        primaryLabel,
      );
    } catch (error) {
      if (primaryInputPath !== sourceInputPath) {
        throw error;
      }

      logJob(
        jobId,
        `direct input failed, falling back to prepared wav: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      const preparedInputPath = await getLocalWhisperInputPath(
        config,
        sourceInputPath,
        sourceWavPath,
        jobId,
      );
      text = await runLocalWhisperWithRetries(
        config,
        preparedInputPath,
        jobId,
        audioDurationSeconds,
        'prepared',
      );
    }

    if (
      primaryInputPath === sourceInputPath &&
      config.audioPreprocessEnabled &&
      isTranscriptSuspiciouslyShort(audioDurationSeconds, text)
    ) {
      const preparedInputPath = await getLocalWhisperInputPath(
        config,
        sourceInputPath,
        sourceWavPath,
        jobId,
      );
      const preparedText = await runLocalWhisperWithRetries(
        config,
        preparedInputPath,
        jobId,
        audioDurationSeconds,
        'prepared',
      );

      if (getCompactLength(preparedText) > getCompactLength(text)) {
        logJob(jobId, 'prepared transcript is longer, using it');
        text = preparedText;
      }
    }
  }

  return {
    backend: 'local',
    text,
  };
}

async function transcribeWithOpenAiFlow(
  config: AppConfig,
  sourceInputPath: string,
  jobId: string,
): Promise<TranscriptBundle> {
  const fileStats = await stat(sourceInputPath);

  if (fileStats.size > config.openAiMaxUploadBytes) {
    throw new Error(
      `Audio file is ${formatBytes(
        fileStats.size,
      )}, which is above the configured OpenAI upload cap of ${formatBytes(
        config.openAiMaxUploadBytes,
      )}.`,
    );
  }

  logJob(jobId, `using OpenAI model ${config.openAiTranscribeModel}`);
  const text = await transcribeWithOpenAi(config, sourceInputPath);

  return {
    backend: 'openai',
    text,
  };
}

export async function transcribeTelegramFile(
  bot: Telegraf<any>,
  config: AppConfig,
  fileId: string,
  extension: string,
  jobId: string,
  audioDurationSeconds?: number,
): Promise<string> {
  const sourceInputPath = path.join(config.tempDir, `audio-${jobId}${extension}`);
  const sourceWavPath = path.join(config.tempDir, `audio-${jobId}.wav`);

  try {
    await downloadTelegramFile(bot, config, fileId, sourceInputPath);
    logJob(jobId, `downloaded ${sourceInputPath}`);

    const primaryBackend = resolvePrimaryBackend(config);
    let bundle: TranscriptBundle;

    if (primaryBackend === 'openai') {
      try {
        bundle = await transcribeWithOpenAiFlow(config, sourceInputPath, jobId);
      } catch (error) {
        if (!isLocalWhisperConfigured(config)) {
          throw error;
        }

        logJob(
          jobId,
          `OpenAI failed, falling back to local whisper.cpp: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        bundle = await transcribeWithLocalFlow(
          config,
          sourceInputPath,
          sourceWavPath,
          jobId,
          audioDurationSeconds,
        );
      }
    } else {
      bundle = await transcribeWithLocalFlow(
        config,
        sourceInputPath,
        sourceWavPath,
        jobId,
        audioDurationSeconds,
      );
    }

    logJob(jobId, `transcription completed via ${bundle.backend}`);
    return bundle.text.trim();
  } finally {
    await safeDeleteFiles([sourceInputPath, sourceWavPath]);
  }
}
