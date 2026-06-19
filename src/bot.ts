import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Telegraf } from 'telegraf';
import { message } from 'telegraf/filters';

import {
  isFasterWhisperConfigured,
  isLocalWhisperConfigured,
  resolveLocalBackendLabel,
  isWhisperVadReady,
  resolvePrimaryBackend,
} from './config';
import {
  answerGuestQueryText,
  editGuestMessageText,
  replaceStatusWithTranscript,
  scheduleReplyDeletion,
} from './services/telegram';
import { enqueueTranscriptionTask } from './services/transcription-queue';
import { logJob, transcribeTelegramFile } from './services/transcription';
import type {
  AppConfig,
  GuestUpdate,
  TelegramAudioCarrier,
  TranscriptionTarget,
} from './types';
import { getFileExtension } from './utils/files';

function formatUserError(error: unknown): string {
  const messageText =
    error instanceof Error ? error.message : 'Unexpected transcription error';

  return [
    'Не смог расшифровать аудио.',
    'Проверь настройки local whisper.cpp и попробуй снова.',
    '',
    `Детали: ${messageText}`,
  ].join('\n');
}

function formatGuestError(error: unknown): string {
  const messageText =
    error instanceof Error ? error.message : 'Unexpected transcription error';

  return [
    'Не смог расшифровать аудио.',
    'Ответь сообщением с упоминанием бота именно на voice или audio и попробуй снова.',
    '',
    `Детали: ${messageText}`,
  ].join('\n');
}

function formatProcessingText(): string {
  return 'Пон принял, ждите.';
}

function formatQueuedText(position: number): string {
  return `Пон принял, ставлю в очередь. Перед тобой: ${position - 1}.`;
}

function extractTranscriptionTarget(
  messageText: TelegramAudioCarrier,
): TranscriptionTarget | null {
  if (messageText.voice) {
    return {
      fileId: messageText.voice.file_id,
      extension: '.ogg',
      sourceLabel: 'voice',
      durationSeconds: messageText.voice.duration,
      replyMessageId: messageText.message_id,
    };
  }

  if (messageText.audio) {
    return {
      fileId: messageText.audio.file_id,
      extension: getFileExtension(messageText.audio.file_name, '.audio'),
      sourceLabel: 'audio',
      durationSeconds: messageText.audio.duration,
      replyMessageId: messageText.message_id,
    };
  }

  if (messageText.reply_to_message?.voice) {
    return {
      fileId: messageText.reply_to_message.voice.file_id,
      extension: '.ogg',
      sourceLabel: 'reply voice',
      durationSeconds: messageText.reply_to_message.voice.duration,
      replyMessageId: messageText.reply_to_message.message_id ?? messageText.message_id,
    };
  }

  if (messageText.reply_to_message?.audio) {
    return {
      fileId: messageText.reply_to_message.audio.file_id,
      extension: getFileExtension(
        messageText.reply_to_message.audio.file_name,
        '.audio',
      ),
      sourceLabel: 'reply audio',
      durationSeconds: messageText.reply_to_message.audio.duration,
      replyMessageId: messageText.reply_to_message.message_id ?? messageText.message_id,
    };
  }

  return null;
}

function getMessageRequestText(messageText: TelegramAudioCarrier): string {
  return (messageText.text || messageText.caption || '').trim();
}

function isReplyTarget(
  target: TranscriptionTarget | null,
): target is TranscriptionTarget {
  return Boolean(target && target.sourceLabel.startsWith('reply '));
}

function isReplyTranscriptionRequest(
  ctx: any,
  messageText: TelegramAudioCarrier,
  target: TranscriptionTarget | null,
): target is TranscriptionTarget {
  if (!isReplyTarget(target)) {
    return false;
  }

  const requestText = getMessageRequestText(messageText);

  if (!requestText || requestText.startsWith('/')) {
    return false;
  }

  if (ctx.chat?.type === 'private') {
    return true;
  }

  const username = String(ctx.me || '').toLowerCase();
  return username ? requestText.toLowerCase().includes(`@${username}`) : false;
}

function formatSettingsSummary(config: AppConfig): string {
  const primaryBackend = resolvePrimaryBackend(config);
  const localStatus =
    isFasterWhisperConfigured(config) || isLocalWhisperConfigured(config)
    ? 'ready'
    : 'not configured';
  const localEngine = resolveLocalBackendLabel(config);
  const localModel =
    config.localTranscriptionEngine === 'faster-whisper'
      ? config.fasterWhisperModel
      : config.whisperModelPath
        ? path.basename(config.whisperModelPath)
        : 'none';
  const vadStatus = !config.whisperUseVad
    ? 'off'
    : isWhisperVadReady(config)
      ? 'on'
      : 'requested, model missing';
  const preprocessSteps = config.audioPreprocessEnabled
    ? [
        config.audioDenoiseEnabled ? 'denoise' : null,
        config.audioNormalizeEnabled ? 'normalize' : null,
        config.audioTrimSilenceEnabled ? 'trim-silence' : null,
        `${config.audioTargetChannels}ch/${config.audioTargetSampleRate}Hz`,
      ]
        .filter(Boolean)
        .join(', ')
    : 'off';

  return [
    `Primary backend: ${primaryBackend}`,
    `Requested backend mode: ${config.transcriptionBackend}`,
    `Language mode: ${config.transcriptionLanguage}`,
    `Local backend: ${localStatus}`,
    `Local engine: ${localEngine}`,
    `Local model: ${localModel}`,
    `Inference: ${
      config.localTranscriptionEngine === 'faster-whisper'
        ? `${config.fasterWhisperDevice}/${config.fasterWhisperComputeType}, beam=${config.fasterWhisperBeamSize}`
        : `threads=${config.whisperThreads}`
    }`,
    `Audio preprocess: ${preprocessSteps}`,
    `Local VAD: ${
      config.localTranscriptionEngine === 'faster-whisper'
        ? config.fasterWhisperVadEnabled
          ? 'on'
          : 'off'
        : vadStatus
    }`,
  ].join('\n');
}

function startProcessingIndicator(
  bot: Telegraf<any>,
  chatId: number,
): NodeJS.Timeout {
  const timer = setInterval(() => {
    void bot.telegram.sendChatAction(chatId, 'typing').catch(() => undefined);
  }, 4500);

  timer.unref();
  return timer;
}

function scheduleMessageDeletion(
  bot: Telegraf<any>,
  chatId: number,
  messageId: number,
  delayMs = 10000,
): void {
  const timer = setTimeout(() => {
    void bot.telegram.deleteMessage(chatId, messageId).catch(() => undefined);
  }, delayMs);

  timer.unref();
}

async function sendStatusMessage(
  bot: Telegraf<any>,
  chatId: number,
  requestMessageId: number,
  text: string,
): Promise<number> {
  try {
    const result = await bot.telegram.sendMessage(chatId, text, {
      reply_parameters: {
        message_id: requestMessageId,
      },
    });

    return result.message_id;
  } catch {
    const result = await bot.telegram.sendMessage(chatId, text);
    return result.message_id;
  }
}

async function handleQueuedAudioMessage(
  bot: Telegraf<any>,
  config: AppConfig,
  ctx: any,
  target: TranscriptionTarget,
): Promise<void> {
  const jobId = randomUUID();
  const chatId = ctx.chat.id;
  const requestMessageId = target.replyMessageId ?? ctx.message.message_id;
  const processingText = formatProcessingText();

  logJob(jobId, `request accepted from chat ${chatId} (${target.sourceLabel})`);

  let processingTimer: NodeJS.Timeout | null = null;
  let statusMessageId = 0;
  let transcriptSentMessageIds: number[] = [];

  const queuedTask = enqueueTranscriptionTask(async () => {
    logJob(jobId, `${target.sourceLabel} started in chat ${chatId}`);
    await bot.telegram.sendChatAction(chatId, 'typing').catch(() => undefined);

    const transcript = await transcribeTelegramFile(
      bot,
      config,
      target.fileId,
      target.extension,
      jobId,
      target.durationSeconds,
    );
    transcriptSentMessageIds = await replaceStatusWithTranscript(
      bot,
      chatId,
      statusMessageId,
      transcript,
    );

    scheduleReplyDeletion(bot, config, chatId, transcriptSentMessageIds);
    logJob(jobId, `sent ${transcriptSentMessageIds.length} reply message(s)`);
  });

  logJob(jobId, `queue position ${queuedTask.position}`);

  const queueText =
    queuedTask.position > 1
      ? formatQueuedText(queuedTask.position)
      : processingText;

  statusMessageId = await sendStatusMessage(
    bot,
    chatId,
    requestMessageId,
    queueText,
  );

  void queuedTask.started.then(async () => {
    processingTimer = startProcessingIndicator(bot, chatId);

    if (queuedTask.position > 1 && statusMessageId) {
      await bot.telegram
        .editMessageText(chatId, statusMessageId, undefined, processingText)
        .catch(() => undefined);
    }
  });

  void queuedTask.result
    .catch(async (error) => {
      console.error(`[${jobId}] transcription failed`, error);
      const errorText = formatUserError(error);

      if (statusMessageId) {
        await bot.telegram
          .editMessageText(chatId, statusMessageId, undefined, errorText)
          .catch(async () => {
            await bot.telegram
              .sendMessage(chatId, errorText)
              .catch(() => undefined);
          });
        return;
      }

      await bot.telegram.sendMessage(chatId, errorText).catch(() => undefined);
    })
    .finally(() => {
      if (processingTimer) {
        clearInterval(processingTimer);
      }

      if (statusMessageId && transcriptSentMessageIds.length === 0) {
        scheduleMessageDeletion(bot, chatId, statusMessageId, 10000);
      }
    });
}

async function handleGuestAudioMessage(
  bot: Telegraf<any>,
  config: AppConfig,
  guestMessage: TelegramAudioCarrier,
): Promise<void> {
  const jobId = randomUUID();
  const guestQueryId = guestMessage.guest_query_id;

  if (!guestQueryId) {
    logJob(jobId, 'guest update missing guest_query_id');
    return;
  }

  logJob(
    jobId,
    `guest message received from chat ${guestMessage.chat?.id ?? 'unknown'}`,
  );

  const target = extractTranscriptionTarget(guestMessage);

  if (!target) {
    await answerGuestQueryText(
      bot,
      guestQueryId,
      'Ответь сообщением с упоминанием бота на voice или audio в этом чате, и я пришлю расшифровку.',
      'Как использовать',
    );
    logJob(jobId, 'guest usage hint sent');
    return;
  }

  logJob(jobId, `guest target detected: ${target.sourceLabel}`);

  const queuedTask = enqueueTranscriptionTask(async () => {
    logJob(jobId, `guest ${target.sourceLabel} started`);

    const transcript = await transcribeTelegramFile(
      bot,
      config,
      target.fileId,
      target.extension,
      jobId,
      target.durationSeconds,
    );

    return transcript;
  });

  logJob(jobId, `queue position ${queuedTask.position}`);

  const initialText =
    queuedTask.position > 1
      ? formatQueuedText(queuedTask.position)
      : formatProcessingText();
  const inlineMessageId = await answerGuestQueryText(
    bot,
    guestQueryId,
    initialText,
    'Пон пон для расшифровки',
  );

  void queuedTask.started.then(async () => {
    if (queuedTask.position > 1) {
      await editGuestMessageText(bot, inlineMessageId, formatProcessingText())
        .then(() => {
          logJob(jobId, 'guest placeholder switched to processing');
        })
        .catch(() => undefined);
    }
  });

  void queuedTask.result
    .then(async (transcript) => {
      await editGuestMessageText(bot, inlineMessageId, transcript);
      logJob(jobId, 'guest reply sent');
    })
    .catch(async (error) => {
      console.error(`[${jobId}] guest transcription failed`, error);

      await editGuestMessageText(bot, inlineMessageId, formatGuestError(error))
        .then(() => {
          logJob(jobId, 'guest error sent');
        })
        .catch((guestReplyError) => {
          console.error(
            `[${jobId}] failed to edit guest inline message`,
            guestReplyError,
          );
        });
    });
}

export function createBot(config: AppConfig): Telegraf<any> {
  const bot = new Telegraf(config.botToken);

  bot.use(async (ctx, next) => {
    const guestMessage = (ctx.update as GuestUpdate).guest_message;

    if (!guestMessage) {
      return next();
    }

    await handleGuestAudioMessage(bot, config, guestMessage);
  });

  bot.start(async (ctx) => {
    await ctx.reply(
      [
        'Пришли voice или audio, и я пришлю расшифровку.',
        '',
        'Сейчас включен простой локальный режим:',
        `- Backend: ${resolvePrimaryBackend(config)}`,
        `- Language mode: ${config.transcriptionLanguage}`,
        '',
        'Команды:',
        '/help - краткая справка',
        '/settings - показать активные настройки',
      ].join('\n'),
    );
  });

  bot.help(async (ctx) => {
    await ctx.reply(
      [
        'Что умеет бот:',
        '- Принимает voice и audio в личке и группах',
        '- Может отвечать через Guest Mode',
        '- Расшифровывает локально через whisper.cpp',
        '',
        'Команды:',
        '/start - коротко о боте',
        '/help - эта справка',
        '/settings - текущие настройки',
      ].join('\n'),
    );
  });

  bot.command('settings', async (ctx) => {
    await ctx.reply(formatSettingsSummary(config));
  });

  bot.on(message('voice'), async (ctx) => {
    const target = extractTranscriptionTarget(ctx.message as TelegramAudioCarrier);

    if (!target) {
      return;
    }

    await handleQueuedAudioMessage(bot, config, ctx, target);
  });

  bot.on(message('audio'), async (ctx) => {
    const target = extractTranscriptionTarget(ctx.message as TelegramAudioCarrier);

    if (!target) {
      return;
    }

    await handleQueuedAudioMessage(bot, config, ctx, target);
  });

  bot.on(message('text'), async (ctx) => {
    const target = extractTranscriptionTarget(ctx.message as TelegramAudioCarrier);

    if (
      !isReplyTranscriptionRequest(
        ctx,
        ctx.message as TelegramAudioCarrier,
        target,
      )
    ) {
      return;
    }

    await handleQueuedAudioMessage(bot, config, ctx, target);
  });

  bot.catch((error, ctx) => {
    console.error(`Unhandled bot error for update ${ctx.update.update_id}`, error);
  });

  return bot;
}
