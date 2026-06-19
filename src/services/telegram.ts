import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Telegraf } from 'telegraf';

import type { AppConfig } from '../types';
import { splitText, truncateGuestText } from '../utils/text';

export async function downloadTelegramFile(
  bot: Telegraf<any>,
  config: AppConfig,
  fileId: string,
  targetPath: string,
): Promise<void> {
  const file = await bot.telegram.getFile(fileId);

  if (!file.file_path) {
    throw new Error('Telegram did not return a downloadable file path.');
  }

  const fileUrl = `https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`;
  const response = await fetch(fileUrl);

  if (!response.ok || !response.body) {
    throw new Error(
      `Failed to download file from Telegram: HTTP ${response.status}`,
    );
  }

  await pipeline(
    Readable.fromWeb(response.body as any),
    createWriteStream(targetPath),
  );
}

export async function sendTranscript(
  bot: Telegraf<any>,
  chatId: number,
  replyToMessageId: number,
  transcript: string,
): Promise<number[]> {
  const parts = splitText(transcript);
  const sentMessageIds: number[] = [];

  for (let index = 0; index < parts.length; index += 1) {
    const prefix = parts.length > 1 ? `Part ${index + 1}/${parts.length}\n\n` : '';
    const text = `${prefix}${parts[index]}`;
    let messageResult;

    if (index === 0) {
      try {
        messageResult = await bot.telegram.sendMessage(chatId, text, {
          reply_parameters: {
            message_id: replyToMessageId,
          },
        });
      } catch (error: any) {
        const replyTargetMissing =
          error?.response?.error_code === 400 &&
          /message to be replied not found/i.test(
            String(error?.response?.description ?? ''),
          );

        if (!replyTargetMissing) {
          throw error;
        }

        messageResult = await bot.telegram.sendMessage(chatId, text);
      }
    } else {
      messageResult = await bot.telegram.sendMessage(chatId, text);
    }

    sentMessageIds.push(messageResult.message_id);
  }

  return sentMessageIds;
}

export async function replaceStatusWithTranscript(
  bot: Telegraf<any>,
  chatId: number,
  statusMessageId: number,
  transcript: string,
): Promise<number[]> {
  const parts = splitText(transcript);
  const sentMessageIds: number[] = [];

  for (let index = 0; index < parts.length; index += 1) {
    const prefix = parts.length > 1 ? `Part ${index + 1}/${parts.length}\n\n` : '';
    const text = `${prefix}${parts[index]}`;

    if (index === 0) {
      await bot.telegram.editMessageText(
        chatId,
        statusMessageId,
        undefined,
        text,
      );
      sentMessageIds.push(statusMessageId);
      continue;
    }

    const messageResult = await bot.telegram.sendMessage(chatId, text);
    sentMessageIds.push(messageResult.message_id);
  }

  return sentMessageIds;
}

export function scheduleReplyDeletion(
  bot: Telegraf<any>,
  config: AppConfig,
  chatId: number,
  messageIds: number[],
): void {
  if (config.replyTtlMs <= 0) {
    return;
  }

  for (const messageId of messageIds) {
    const timer = setTimeout(() => {
      void bot.telegram.deleteMessage(chatId, messageId).catch(() => undefined);
    }, config.replyTtlMs);

    timer.unref();
  }
}

export async function answerGuestQueryText(
  bot: Telegraf<any>,
  guestQueryId: string,
  text: string,
  title = 'Voice transcription',
): Promise<string> {
  const result = {
    type: 'article',
    id: randomUUID(),
    title,
    input_message_content: {
      message_text: truncateGuestText(text),
    },
  };

  const sentGuestMessage = await (bot.telegram as any).callApi('answerGuestQuery', {
    guest_query_id: guestQueryId,
    result,
  });

  const inlineMessageId = String(sentGuestMessage?.inline_message_id ?? '');

  if (!inlineMessageId) {
    throw new Error('Telegram did not return inline_message_id for guest reply.');
  }

  return inlineMessageId;
}

export async function editGuestMessageText(
  bot: Telegraf<any>,
  inlineMessageId: string,
  text: string,
): Promise<void> {
  await (bot.telegram as any).callApi('editMessageText', {
    inline_message_id: inlineMessageId,
    text: truncateGuestText(text),
  });
}
