export function normalizeCommandTranscript(rawOutput: string): string {
  return rawOutput
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter(
      (line) =>
        !/^(whisper_|system_info:|main:|output_txt:|output_vtt:|output_srt:|output_csv:|output_json:|error:|failed to read audio)/i.test(
          line,
        ),
    )
    .join('\n')
    .trim();
}

export function tryParseJson(rawText: string): unknown {
  try {
    return JSON.parse(rawText);
  } catch {
    return rawText;
  }
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function splitText(text: string, maxLength = 3800): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();

  if (normalized.length <= maxLength) {
    return [normalized];
  }

  const chunks: string[] = [];
  let rest = normalized;

  while (rest.length > maxLength) {
    let splitIndex = rest.lastIndexOf('\n\n', maxLength);

    if (splitIndex < Math.floor(maxLength * 0.6)) {
      splitIndex = rest.lastIndexOf('\n', maxLength);
    }

    if (splitIndex < Math.floor(maxLength * 0.6)) {
      splitIndex = rest.lastIndexOf(' ', maxLength);
    }

    if (splitIndex <= 0) {
      splitIndex = maxLength;
    }

    chunks.push(rest.slice(0, splitIndex).trim());
    rest = rest.slice(splitIndex).trimStart();
  }

  if (rest) {
    chunks.push(rest);
  }

  return chunks;
}

export function truncateGuestText(text: string, maxLength = 3900): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 14).trimEnd()}\n\n[Truncated]`;
}
