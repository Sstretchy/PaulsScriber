import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

import type {
  AppConfig,
  FasterWhisperComputeType,
  FasterWhisperDevice,
  LocalTranscriptionEngine,
  RuntimeBackend,
  TranscriptionBackend,
  TranscriptionLanguage,
} from './types';

const projectRoot = process.cwd();
const OPENAI_DEFAULT_UPLOAD_MB = 24;

function getRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }

  return value;
}

function getOptionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function resolveFromRoot(targetPath: string): string {
  if (path.isAbsolute(targetPath)) {
    return targetPath;
  }

  return path.resolve(projectRoot, targetPath);
}

function resolveOptionalFromRoot(targetPath: string | undefined): string | null {
  if (!targetPath) {
    return null;
  }

  return resolveFromRoot(targetPath);
}

function parseNumberEnv(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseBooleanEnv(
  value: string | undefined,
  fallback: boolean,
): boolean {
  if (!value) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();

  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) {
    return true;
  }

  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) {
    return false;
  }

  return fallback;
}

function parseEnumEnv<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  if (!value) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase() as T;
  return allowed.includes(normalized) ? normalized : fallback;
}

export function buildConfig(): AppConfig {
  const tempTtlHours = parseNumberEnv(process.env.TEMP_TTL_HOURS, 24);
  const replyTtlHours = parseNumberEnv(process.env.REPLY_TTL_HOURS, 24);
  const defaultThreads =
    typeof os.availableParallelism === 'function'
      ? Math.max(1, Math.min(8, os.availableParallelism() - 1))
      : 4;
  const transcriptionLanguage = parseEnumEnv<TranscriptionLanguage>(
    process.env.TRANSCRIBE_LANGUAGE?.trim() ||
      process.env.WHISPER_LANGUAGE?.trim(),
    ['auto', 'ru', 'en', 'hy'],
    'auto',
  );
  const localTranscriptionEngine = parseEnumEnv<LocalTranscriptionEngine>(
    process.env.LOCAL_TRANSCRIBE_ENGINE,
    ['faster-whisper', 'whisper.cpp'],
    'faster-whisper',
  );
  const fasterWhisperCpuThreads = Math.max(
    1,
    Math.floor(parseNumberEnv(process.env.FASTER_WHISPER_CPU_THREADS, 4)),
  );

  return {
    botToken: getRequiredEnv('BOT_TOKEN'),
    ffmpegPath: resolveOptionalFromRoot(
      getOptionalEnv('FFMPEG_PATH') || ffmpegPath || undefined,
    ),
    localTranscriptionEngine,
    whisperCliPath: resolveOptionalFromRoot(getOptionalEnv('WHISPER_CLI_PATH')),
    whisperModelPath: resolveOptionalFromRoot(
      getOptionalEnv('WHISPER_MODEL_PATH'),
    ),
    whisperVadModelPath: resolveOptionalFromRoot(
      getOptionalEnv('WHISPER_VAD_MODEL_PATH'),
    ),
    fasterWhisperPythonCommand:
      getOptionalEnv('FASTER_WHISPER_PYTHON') || 'python',
    fasterWhisperModel: getOptionalEnv('FASTER_WHISPER_MODEL') || 'large-v3',
    fasterWhisperDevice: parseEnumEnv<FasterWhisperDevice>(
      process.env.FASTER_WHISPER_DEVICE,
      ['auto', 'cuda', 'cpu'],
      'cuda',
    ),
    fasterWhisperComputeType: parseEnumEnv<FasterWhisperComputeType>(
      process.env.FASTER_WHISPER_COMPUTE_TYPE,
      ['auto', 'float16', 'int8_float16', 'int8', 'float32'],
      'float16',
    ),
    fasterWhisperCpuThreads,
    fasterWhisperBeamSize: Math.max(
      1,
      Math.floor(parseNumberEnv(process.env.FASTER_WHISPER_BEAM_SIZE, 5)),
    ),
    fasterWhisperVadEnabled: parseBooleanEnv(
      process.env.FASTER_WHISPER_VAD,
      false,
    ),
    fasterWhisperCacheDir: resolveOptionalFromRoot(
      getOptionalEnv('FASTER_WHISPER_CACHE_DIR'),
    ),
    tempDir: resolveFromRoot(
      getOptionalEnv('TEMP_DIR') ||
        path.join(os.tmpdir(), 'telegram-whisper-local-bot'),
    ),
    tempTtlMs: tempTtlHours * 60 * 60 * 1000,
    replyTtlMs: replyTtlHours * 60 * 60 * 1000,
    transcriptionBackend: parseEnumEnv<TranscriptionBackend>(
      process.env.TRANSCRIBE_BACKEND,
      ['auto', 'openai', 'local'],
      'local',
    ),
    transcriptionLanguage,
    transcriptionPrompt: getOptionalEnv('TRANSCRIBE_PROMPT') || '',
    audioPreprocessEnabled: parseBooleanEnv(
      process.env.AUDIO_PREPROCESS_ENABLED,
      true,
    ),
    audioDenoiseEnabled: parseBooleanEnv(process.env.AUDIO_DENOISE, true),
    audioDenoiseAmount: Math.min(
      97,
      Math.max(0.01, parseNumberEnv(process.env.AUDIO_DENOISE_AMOUNT, 12)),
    ),
    audioNormalizeEnabled: parseBooleanEnv(process.env.AUDIO_NORMALIZE, true),
    audioTrimSilenceEnabled: parseBooleanEnv(
      process.env.AUDIO_TRIM_SILENCE,
      true,
    ),
    audioSilenceThresholdDb: Math.min(
      -20,
      Math.max(-80, parseNumberEnv(process.env.AUDIO_SILENCE_THRESHOLD_DB, -50)),
    ),
    audioSilenceMinDurationMs: Math.max(
      100,
      Math.floor(parseNumberEnv(process.env.AUDIO_SILENCE_MIN_MS, 900)),
    ),
    audioSilenceKeepMs: Math.max(
      0,
      Math.floor(parseNumberEnv(process.env.AUDIO_SILENCE_KEEP_MS, 200)),
    ),
    audioTargetSampleRate: Math.max(
      8000,
      Math.floor(parseNumberEnv(process.env.AUDIO_TARGET_SAMPLE_RATE, 16000)),
    ),
    audioTargetChannels: Math.max(
      1,
      Math.min(2, Math.floor(parseNumberEnv(process.env.AUDIO_TARGET_CHANNELS, 1))),
    ),
    whisperNoGpu: parseBooleanEnv(process.env.WHISPER_NO_GPU, true),
    whisperThreads: Math.max(
      1,
      Math.floor(parseNumberEnv(process.env.WHISPER_THREADS, defaultThreads)),
    ),
    whisperUseVad: parseBooleanEnv(process.env.WHISPER_USE_VAD, false),
    openAiApiKey: getOptionalEnv('OPENAI_API_KEY') || null,
    openAiBaseUrl: (
      getOptionalEnv('OPENAI_BASE_URL') || 'https://api.openai.com/v1'
    ).replace(/\/+$/, ''),
    openAiTranscribeModel:
      getOptionalEnv('OPENAI_TRANSCRIBE_MODEL') || 'gpt-4o-transcribe',
    openAiRequestTimeoutMs: Math.max(
      5000,
      Math.floor(parseNumberEnv(process.env.OPENAI_TIMEOUT_MS, 120000)),
    ),
    openAiMaxUploadBytes: Math.max(
      1_000_000,
      Math.floor(
        parseNumberEnv(
          process.env.OPENAI_MAX_UPLOAD_MB,
          OPENAI_DEFAULT_UPLOAD_MB,
        ) *
          1024 *
          1024,
      ),
    ),
  };
}

export function isOpenAiConfigured(config: AppConfig): boolean {
  return Boolean(config.openAiApiKey);
}

export function isFasterWhisperConfigured(config: AppConfig): boolean {
  return Boolean(config.ffmpegPath && config.fasterWhisperPythonCommand);
}

export function isLocalWhisperConfigured(config: AppConfig): boolean {
  return Boolean(
    config.ffmpegPath && config.whisperCliPath && config.whisperModelPath,
  );
}

export function isWhisperVadReady(config: AppConfig): boolean {
  return Boolean(config.whisperUseVad && config.whisperVadModelPath);
}

export function isLocalTranscriptionConfigured(config: AppConfig): boolean {
  return (
    isFasterWhisperConfigured(config) || isLocalWhisperConfigured(config)
  );
}

export function resolveLocalBackendLabel(config: AppConfig): string {
  if (
    config.localTranscriptionEngine === 'faster-whisper' &&
    isFasterWhisperConfigured(config)
  ) {
    return `faster-whisper (${config.fasterWhisperModel})`;
  }

  if (isLocalWhisperConfigured(config)) {
    return config.whisperModelPath
      ? `whisper.cpp (${path.basename(config.whisperModelPath)})`
      : 'whisper.cpp';
  }

  if (config.localTranscriptionEngine === 'faster-whisper') {
    return `faster-whisper (${config.fasterWhisperModel})`;
  }

  return config.whisperModelPath
    ? `whisper.cpp (${path.basename(config.whisperModelPath)})`
    : 'whisper.cpp';
}

export function resolvePrimaryBackend(config: AppConfig): RuntimeBackend {
  if (config.transcriptionBackend === 'openai') {
    return 'openai';
  }

  if (config.transcriptionBackend === 'local') {
    return 'local';
  }

  return isOpenAiConfigured(config) ? 'openai' : 'local';
}
