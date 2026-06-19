import type { AppConfig } from '../types';
import { runCommand } from '../utils/command';
import { normalizeCommandTranscript } from '../utils/text';

function extractFatalWhisperError(rawOutput: string): string | null {
  const errorLines = rawOutput
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) =>
      /^(error:|failed to read audio|failed to open audio|unknown error)/i.test(
        line,
      ),
    );

  return errorLines.length > 0 ? errorLines.join('\n') : null;
}

function formatDurationSeconds(durationMs: number): string {
  const seconds = durationMs / 1000;
  return Number.isInteger(seconds)
    ? String(seconds)
    : seconds.toFixed(2).replace(/\.?0+$/, '');
}

function buildAudioPreprocessFilters(config: AppConfig): string[] {
  const filters: string[] = [];

  if (config.audioDenoiseEnabled) {
    filters.push(`afftdn=nr=${config.audioDenoiseAmount}:tn=1:gs=5`);
  }

  if (config.audioNormalizeEnabled) {
    filters.push('speechnorm=e=6.25:r=0.0001:l=1');
  }

  if (config.audioTrimSilenceEnabled) {
    const threshold = `${config.audioSilenceThresholdDb}dB`;
    const minSilence = formatDurationSeconds(config.audioSilenceMinDurationMs);
    const keepSilence = formatDurationSeconds(config.audioSilenceKeepMs);

    filters.push(
      [
        'silenceremove=start_periods=1',
        'start_duration=0.20',
        `start_threshold=${threshold}`,
        `start_silence=${keepSilence}`,
        'stop_periods=-1',
        `stop_duration=${minSilence}`,
        `stop_threshold=${threshold}`,
        `stop_silence=${keepSilence}`,
        'detection=rms',
      ].join(':'),
    );
  }

  return filters;
}

export async function convertAudioToWav(
  config: AppConfig,
  sourcePath: string,
  outputPath: string,
): Promise<void> {
  const ffmpegBinary = config.ffmpegPath;

  if (!ffmpegBinary) {
    throw new Error('ffmpeg is not configured.');
  }

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-vn',
    '-sn',
    '-dn',
    '-i',
    sourcePath,
  ];
  const filters = config.audioPreprocessEnabled
    ? buildAudioPreprocessFilters(config)
    : [];

  if (filters.length > 0) {
    args.push('-af', filters.join(','));
  }

  args.push(
    '-ar',
    String(config.audioTargetSampleRate),
    '-ac',
    String(config.audioTargetChannels),
    '-c:a',
    'pcm_s16le',
    outputPath,
  );

  await runCommand(ffmpegBinary, args);
}

export async function runLocalWhisper(
  config: AppConfig,
  sourcePath: string,
  options: {
    translateToEnglish?: boolean;
    useVad?: boolean;
  } = {},
): Promise<string> {
  if (!config.whisperCliPath || !config.whisperModelPath) {
    throw new Error('Local whisper.cpp runtime is not configured.');
  }

  const args = [
    '--model',
    config.whisperModelPath,
    '--file',
    sourcePath,
    '--language',
    config.transcriptionLanguage,
    '--no-prints',
    '--no-timestamps',
    '--threads',
    String(config.whisperThreads),
  ];

  if (config.whisperNoGpu) {
    args.push('--no-gpu');
  }

  const useVad =
    options.useVad ?? (config.whisperUseVad && Boolean(config.whisperVadModelPath));

  if (useVad && config.whisperVadModelPath) {
    args.push('--vad');
    args.push('--vad-model', config.whisperVadModelPath);
  }

  if (config.transcriptionPrompt) {
    args.push('--prompt', config.transcriptionPrompt);
  }

  if (options.translateToEnglish && config.transcriptionLanguage !== 'en') {
    args.push('--translate');
  }

  const result = await runCommand(config.whisperCliPath, args);
  const rawOutput = [result.stdout, result.stderr]
    .map((value) => value.replace(/\r\n/g, '\n').trim())
    .filter(Boolean)
    .join('\n');
  const fatalError = extractFatalWhisperError(rawOutput);

  if (fatalError) {
    throw new Error(fatalError);
  }

  const transcript = normalizeCommandTranscript(rawOutput);

  if (!transcript) {
    throw new Error(rawOutput || 'Whisper returned an empty transcript.');
  }

  return transcript;
}
