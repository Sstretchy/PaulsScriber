# Telegram Audio Transcriber

Telegram bot for `voice` and `audio` transcription with a local GPU-first `faster-whisper` pipeline tuned for speech quality.

## Features

- accepts Telegram `voice` and `audio`
- supports `Guest Mode`
- supports `auto`, `ru`, `en`, and `hy` language modes
- keeps a persistent local transcription worker instead of starting a new CLI model for every file
- preprocesses audio before local transcription:
- noise reduction
- speech loudness normalization
- long-silence trimming
- mono `16 kHz` WAV conversion
- supports `faster-whisper` on CUDA and `whisper.cpp` as fallback

## Setup

1. Install dependencies:

```powershell
npm install
```

2. Copy `.env.example` to `.env` if needed.

3. Fill in:

- `BOT_TOKEN`

4. Local runtime:

- `FASTER_WHISPER_PYTHON`
- `FASTER_WHISPER_MODEL`

5. Keep `FFMPEG_PATH` empty if you want to use bundled `ffmpeg-static`.

6. Install the isolated Python runtime for `faster-whisper`:

```powershell
python -m venv .venv-faster-whisper
.\.venv-faster-whisper\Scripts\python.exe -m pip install -r requirements-faster-whisper.txt
```

## Recommended config

```env
TRANSCRIBE_BACKEND=local
TRANSCRIBE_LANGUAGE=auto
LOCAL_TRANSCRIBE_ENGINE=faster-whisper
AUDIO_PREPROCESS_ENABLED=true
AUDIO_DENOISE=true
AUDIO_NORMALIZE=true
AUDIO_TRIM_SILENCE=false
AUDIO_TARGET_SAMPLE_RATE=16000
AUDIO_TARGET_CHANNELS=1
FASTER_WHISPER_PYTHON=.venv-faster-whisper/Scripts/python.exe
FASTER_WHISPER_MODEL=turbo
FASTER_WHISPER_DEVICE=cuda
FASTER_WHISPER_COMPUTE_TYPE=float16
FASTER_WHISPER_BEAM_SIZE=5
FASTER_WHISPER_VAD=false
```

Use `TRANSCRIBE_LANGUAGE=hy` for Armenian-only audio, or keep `auto` if chats can switch languages.

## Run

Development:

```powershell
npm run dev
```

Build and start:

```powershell
npm run build
npm start
```

PM2:

```powershell
npm run pm2:start
npm run pm2:status
npm run pm2:logs
```

## Bot commands

- `/start`
- `/help`
- `/settings`

## Local engine notes

- Default local engine: `faster-whisper` with `turbo` on CUDA
- If you want higher quality and can accept slower inference, switch `FASTER_WHISPER_MODEL=large-v3`
- `whisper.cpp` paths remain in `.env` as a local fallback if the Python GPU runtime fails

## References

- faster-whisper: `https://github.com/SYSTRAN/faster-whisper`
- whisper.cpp: `https://github.com/ggml-org/whisper.cpp`
- whisper.cpp VAD models: `https://huggingface.co/ggml-org/whisper-vad`
