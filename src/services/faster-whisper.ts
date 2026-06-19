import path from 'node:path';
import readline from 'node:readline';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

import type { AppConfig } from '../types';

type ReadyEvent = {
  event: 'ready';
  model: string;
  device: string;
  compute_type: string;
};

type LoadingEvent = {
  event: 'loading';
  model: string;
  device: string;
  compute_type: string;
};

type LogEvent = {
  event: 'log';
  level: 'info' | 'warning' | 'error';
  message: string;
};

type WorkerSuccessResponse = {
  id: string;
  ok: true;
  text: string;
  detected_language?: string | null;
};

type WorkerErrorResponse = {
  id: string;
  ok: false;
  error: string;
};

type WorkerMessage =
  | ReadyEvent
  | LoadingEvent
  | LogEvent
  | WorkerSuccessResponse
  | WorkerErrorResponse;

type PendingRequest = {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
};

class FasterWhisperWorkerClient {
  private readonly config: AppConfig;
  private readonly signature: string;
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, PendingRequest>();
  private startPromise: Promise<void> | null = null;
  private requestSequence = 0;

  constructor(config: AppConfig) {
    this.config = config;
    this.signature = JSON.stringify({
      python: config.fasterWhisperPythonCommand,
      model: config.fasterWhisperModel,
      device: config.fasterWhisperDevice,
      computeType: config.fasterWhisperComputeType,
      cpuThreads: config.fasterWhisperCpuThreads,
      cacheDir: config.fasterWhisperCacheDir,
    });
  }

  matchesConfig(config: AppConfig): boolean {
    return (
      this.signature ===
      JSON.stringify({
        python: config.fasterWhisperPythonCommand,
        model: config.fasterWhisperModel,
        device: config.fasterWhisperDevice,
        computeType: config.fasterWhisperComputeType,
        cpuThreads: config.fasterWhisperCpuThreads,
        cacheDir: config.fasterWhisperCacheDir,
      })
    );
  }

  async ensureStarted(): Promise<void> {
    if (this.startPromise) {
      return this.startPromise;
    }

    const workerScriptPath = path.join(
      process.cwd(),
      'python',
      'faster_whisper_worker.py',
    );

    this.startPromise = new Promise<void>((resolve, reject) => {
      const args = [
        '-X',
        'utf8',
        '-u',
        workerScriptPath,
        '--model',
        this.config.fasterWhisperModel,
        '--device',
        this.config.fasterWhisperDevice,
        '--compute-type',
        this.config.fasterWhisperComputeType,
        '--cpu-threads',
        String(this.config.fasterWhisperCpuThreads),
      ];

      if (this.config.fasterWhisperCacheDir) {
        args.push('--cache-dir', this.config.fasterWhisperCacheDir);
      }

      const child = spawn(this.config.fasterWhisperPythonCommand, args, {
        cwd: process.cwd(),
        env: {
          ...process.env,
          HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      this.child = child;

      let resolved = false;
      let stderrTail = '';

      const rl = readline.createInterface({
        input: child.stdout,
        crlfDelay: Infinity,
      });

      rl.on('line', (line) => {
        const trimmed = line.trim();

        if (!trimmed) {
          return;
        }

        let message: WorkerMessage;

        try {
          message = JSON.parse(trimmed) as WorkerMessage;
        } catch {
          console.warn(`[faster-whisper] non-JSON output: ${trimmed}`);
          return;
        }

        if ('event' in message) {
          if (message.event === 'loading') {
            console.log(
              `[faster-whisper] loading ${message.model} on ${message.device} (${message.compute_type})`,
            );
            return;
          }

          if (message.event === 'log') {
            const prefix = `[faster-whisper] ${message.level}`;
            if (message.level === 'error') {
              console.error(`${prefix}: ${message.message}`);
            } else {
              console.log(`${prefix}: ${message.message}`);
            }
            return;
          }

          if (message.event === 'ready') {
            resolved = true;
            console.log(
              `[faster-whisper] ready: ${message.model} on ${message.device} (${message.compute_type})`,
            );
            resolve();
          }

          return;
        }

        const pending = this.pending.get(message.id);

        if (!pending) {
          return;
        }

        this.pending.delete(message.id);

        if (message.ok) {
          pending.resolve(message.text);
          return;
        }

        pending.reject(new Error(message.error));
      });

      child.stderr.on('data', (chunk) => {
        const text = chunk.toString();
        stderrTail = `${stderrTail}${text}`.slice(-4000);
        const trimmed = text.trim();

        if (trimmed) {
          console.error(`[faster-whisper] stderr: ${trimmed}`);
        }
      });

      child.once('error', (error) => {
        if (!resolved) {
          reject(error);
        }
        this.rejectAllPending(
          new Error(`faster-whisper worker failed to start: ${error.message}`),
        );
        this.reset();
      });

      child.once('exit', (code, signal) => {
        const details = stderrTail.trim();
        const reason = `faster-whisper worker exited (code=${code}, signal=${signal ?? 'null'})`;

        if (!resolved) {
          reject(new Error(details ? `${reason}\n${details}` : reason));
        }

        this.rejectAllPending(new Error(details ? `${reason}\n${details}` : reason));
        this.reset();
      });
    });

    return this.startPromise;
  }

  async transcribe(
    audioPath: string,
    options: {
      language: string;
      prompt: string;
      beamSize: number;
      vadFilter: boolean;
    },
  ): Promise<string> {
    await this.ensureStarted();

    if (!this.child) {
      throw new Error('faster-whisper worker is not available.');
    }

    const id = `fw-${++this.requestSequence}`;
    const payload = JSON.stringify({
      id,
      action: 'transcribe',
      audio_path: audioPath,
      language: options.language,
      prompt: options.prompt,
      beam_size: options.beamSize,
      vad_filter: options.vadFilter,
    });

    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });

      this.child!.stdin.write(`${payload}\n`, (error) => {
        if (!error) {
          return;
        }

        this.pending.delete(id);
        reject(error);
      });
    });
  }

  async dispose(): Promise<void> {
    if (!this.child) {
      return;
    }

    const child = this.child;
    this.child = null;
    this.startPromise = null;

    child.stdin.end();

    if (child.exitCode !== null || child.killed) {
      return;
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 3000);

      timer.unref();

      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private rejectAllPending(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }

    this.pending.clear();
  }

  private reset(): void {
    this.child = null;
    this.startPromise = null;
  }
}

let workerClient: FasterWhisperWorkerClient | null = null;

function getWorkerClient(config: AppConfig): FasterWhisperWorkerClient {
  if (!workerClient || !workerClient.matchesConfig(config)) {
    workerClient = new FasterWhisperWorkerClient(config);
  }

  return workerClient;
}

export async function warmUpFasterWhisperWorker(
  config: AppConfig,
): Promise<void> {
  await getWorkerClient(config).ensureStarted();
}

export async function transcribeWithFasterWhisper(
  config: AppConfig,
  audioPath: string,
): Promise<string> {
  return getWorkerClient(config).transcribe(audioPath, {
    language: config.transcriptionLanguage,
    prompt: config.transcriptionPrompt,
    beamSize: config.fasterWhisperBeamSize,
    vadFilter: config.fasterWhisperVadEnabled,
  });
}

export async function shutdownFasterWhisperWorker(): Promise<void> {
  if (!workerClient) {
    return;
  }

  const client = workerClient;
  workerClient = null;
  await client.dispose();
}
