import { buildConfig, resolvePrimaryBackend } from './config';
import { createBot } from './bot';
import { prepareRuntime } from './runtime';
import {
  shutdownFasterWhisperWorker,
  warmUpFasterWhisperWorker,
} from './services/faster-whisper';

export async function main(): Promise<void> {
  const config = buildConfig();
  await prepareRuntime(config);

  const bot = createBot(config);
  const me = (await bot.telegram.getMe()) as unknown as {
    username?: string;
    supports_guest_queries?: boolean;
  };
  const username = typeof me.username === 'string' ? me.username : 'unknown';
  const supportsGuestQueries = me.supports_guest_queries === true;

  console.log(`Telegram transcriber bot is running as @${username}.`);
  console.log(`Primary backend: ${resolvePrimaryBackend(config)}.`);
  console.log(
    supportsGuestQueries
      ? 'Guest Mode is enabled.'
      : 'Guest Mode is not enabled in BotFather.',
  );

  if (config.localTranscriptionEngine === 'faster-whisper') {
    void warmUpFasterWhisperWorker(config).catch((error) => {
      console.error('faster-whisper warmup failed', error);
    });
  }

  await bot.launch();

  process.once('SIGINT', () => {
    void shutdownFasterWhisperWorker().finally(() => bot.stop('SIGINT'));
  });
  process.once('SIGTERM', () => {
    void shutdownFasterWhisperWorker().finally(() => bot.stop('SIGTERM'));
  });
}
