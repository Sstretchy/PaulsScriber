export type TranscriptionBackend = 'auto' | 'openai' | 'local';
export type TranscriptionLanguage = 'auto' | 'ru' | 'en' | 'hy';
export type RuntimeBackend = 'openai' | 'local';
export type LocalTranscriptionEngine = 'faster-whisper' | 'whisper.cpp';
export type FasterWhisperDevice = 'auto' | 'cuda' | 'cpu';
export type FasterWhisperComputeType =
  | 'auto'
  | 'float16'
  | 'int8_float16'
  | 'int8'
  | 'float32';

export type AppConfig = {
  botToken: string;
  ffmpegPath: string | null;
  localTranscriptionEngine: LocalTranscriptionEngine;
  whisperCliPath: string | null;
  whisperModelPath: string | null;
  whisperVadModelPath: string | null;
  fasterWhisperPythonCommand: string;
  fasterWhisperModel: string;
  fasterWhisperDevice: FasterWhisperDevice;
  fasterWhisperComputeType: FasterWhisperComputeType;
  fasterWhisperCpuThreads: number;
  fasterWhisperBeamSize: number;
  fasterWhisperVadEnabled: boolean;
  fasterWhisperCacheDir: string | null;
  tempDir: string;
  tempTtlMs: number;
  replyTtlMs: number;
  transcriptionBackend: TranscriptionBackend;
  transcriptionLanguage: TranscriptionLanguage;
  transcriptionPrompt: string;
  audioPreprocessEnabled: boolean;
  audioDenoiseEnabled: boolean;
  audioDenoiseAmount: number;
  audioNormalizeEnabled: boolean;
  audioTrimSilenceEnabled: boolean;
  audioSilenceThresholdDb: number;
  audioSilenceMinDurationMs: number;
  audioSilenceKeepMs: number;
  audioTargetSampleRate: number;
  audioTargetChannels: number;
  whisperNoGpu: boolean;
  whisperThreads: number;
  whisperUseVad: boolean;
  openAiApiKey: string | null;
  openAiBaseUrl: string;
  openAiTranscribeModel: string;
  openAiRequestTimeoutMs: number;
  openAiMaxUploadBytes: number;
};

export type TelegramAudioCarrier = {
  message_id?: number;
  text?: string;
  caption?: string;
  guest_query_id?: string;
  voice?: {
    file_id: string;
    duration?: number;
  };
  audio?: {
    file_id: string;
    file_name?: string;
    duration?: number;
  };
  reply_to_message?: TelegramAudioCarrier;
  chat?: {
    id: number;
  };
};

export type GuestUpdate = {
  guest_message?: TelegramAudioCarrier;
};

export type TranscriptionTarget = {
  fileId: string;
  extension: string;
  sourceLabel: string;
  durationSeconds?: number;
  replyMessageId?: number;
};

export type CommandResult = {
  stdout: string;
  stderr: string;
};

export type TranscriptBundle = {
  backend: RuntimeBackend;
  text: string;
};
