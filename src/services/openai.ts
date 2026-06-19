import path from 'node:path';
import { readFile } from 'node:fs/promises';

import type { AppConfig } from '../types';
import { getMimeType } from '../utils/files';
import { tryParseJson } from '../utils/text';

function extractOpenAiErrorMessage(rawBody: string): string {
  const parsed = tryParseJson(rawBody);

  if (
    parsed &&
    typeof parsed === 'object' &&
    'error' in parsed &&
    parsed.error &&
    typeof parsed.error === 'object' &&
    'message' in parsed.error &&
    typeof parsed.error.message === 'string'
  ) {
    return parsed.error.message;
  }

  return rawBody.trim() || 'Unknown OpenAI API error.';
}

async function sendOpenAiFormRequest(
  config: AppConfig,
  endpoint: string,
  form: FormData,
): Promise<unknown> {
  if (!config.openAiApiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
  }

  const response = await fetch(`${config.openAiBaseUrl}${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.openAiApiKey}`,
    },
    body: form,
    signal: AbortSignal.timeout(config.openAiRequestTimeoutMs),
  });
  const rawBody = await response.text();

  if (!response.ok) {
    throw new Error(
      `OpenAI request failed: HTTP ${response.status}. ${extractOpenAiErrorMessage(
        rawBody,
      )}`,
    );
  }

  return tryParseJson(rawBody);
}

function extractOpenAiTranscript(payload: unknown): string {
  if (typeof payload === 'string') {
    const trimmed = payload.trim();

    if (trimmed) {
      return trimmed;
    }
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('OpenAI returned an unexpected transcription payload.');
  }

  if ('text' in payload && typeof payload.text === 'string') {
    const trimmed = payload.text.trim();

    if (trimmed) {
      return trimmed;
    }
  }

  if ('segments' in payload && Array.isArray(payload.segments)) {
    const segmentText = payload.segments
      .map((segment) => {
        if (
          segment &&
          typeof segment === 'object' &&
          'text' in segment &&
          typeof segment.text === 'string'
        ) {
          return segment.text.trim();
        }

        return '';
      })
      .filter(Boolean)
      .join('\n')
      .trim();

    if (segmentText) {
      return segmentText;
    }
  }

  throw new Error('OpenAI returned an empty transcription.');
}

export async function transcribeWithOpenAi(
  config: AppConfig,
  sourcePath: string,
): Promise<string> {
  const fileBuffer = await readFile(sourcePath);
  const fileBlob = new Blob([fileBuffer], {
    type: getMimeType(sourcePath),
  });
  const form = new FormData();

  form.set('file', fileBlob, path.basename(sourcePath));
  form.set('model', config.openAiTranscribeModel);
  form.set('temperature', '0');

  if (config.transcriptionLanguage !== 'auto') {
    form.set('language', config.transcriptionLanguage);
  }

  if (config.transcriptionPrompt) {
    form.set('prompt', config.transcriptionPrompt);
  }

  const payload = await sendOpenAiFormRequest(config, '/audio/transcriptions', form);
  return extractOpenAiTranscript(payload);
}
