import argparse
import json
import os
from pathlib import Path
import site
import sys
import traceback
from typing import Iterable


def configure_windows_cuda_dlls() -> None:
    if os.name != "nt":
        return

    candidate_dirs: list[Path] = []

    for root in site.getsitepackages():
        base = Path(root)
        candidate_dirs.extend(
            [
                base / "nvidia" / "cublas" / "bin",
                base / "nvidia" / "cudnn" / "bin",
            ]
        )

    path_entries = os.environ.get("PATH", "").split(os.pathsep)

    for directory in candidate_dirs:
        if not directory.exists():
            continue

        try:
            os.add_dll_directory(str(directory))
        except (AttributeError, FileNotFoundError):
            pass

        if str(directory) not in path_entries:
            path_entries.insert(0, str(directory))

    os.environ["PATH"] = os.pathsep.join(path_entries)


configure_windows_cuda_dlls()

from faster_whisper import WhisperModel


def configure_utf8_stdio() -> None:
    for stream_name in ("stdin", "stdout", "stderr"):
        stream = getattr(sys, stream_name, None)
        reconfigure = getattr(stream, "reconfigure", None)

        if callable(reconfigure):
            reconfigure(encoding="utf-8")


configure_utf8_stdio()


def emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--device", default="cuda")
    parser.add_argument("--compute-type", default="float16")
    parser.add_argument("--cpu-threads", type=int, default=4)
    parser.add_argument("--cache-dir", default=None)
    return parser.parse_args()


def device_candidates(requested: str) -> list[str]:
    if requested == "auto":
        return ["cuda", "cpu"]

    if requested == "cuda":
        return ["cuda", "cpu"]

    return ["cpu"]


def compute_type_candidates(requested: str, device: str) -> list[str]:
    if requested != "auto":
        if device == "cuda":
            return [requested, "int8_float16", "float16", "int8", "float32"]
        return [requested, "int8", "float32"]

    if device == "cuda":
        return ["float16", "int8_float16", "int8", "float32"]

    return ["int8", "float32"]


def unique_items(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []

    for value in values:
        if value in seen:
            continue
        seen.add(value)
        ordered.append(value)

    return ordered


def load_model(args: argparse.Namespace) -> tuple[WhisperModel, str, str]:
    emit(
        {
            "event": "loading",
            "model": args.model,
            "device": args.device,
            "compute_type": args.compute_type,
        }
    )

    failures: list[str] = []

    for device in device_candidates(args.device):
        for compute_type in unique_items(
            compute_type_candidates(args.compute_type, device)
        ):
            try:
                model = WhisperModel(
                    args.model,
                    device=device,
                    compute_type=compute_type,
                    cpu_threads=args.cpu_threads,
                    download_root=args.cache_dir,
                )
                emit(
                    {
                        "event": "ready",
                        "model": args.model,
                        "device": device,
                        "compute_type": compute_type,
                    }
                )
                return model, device, compute_type
            except Exception as error:  # noqa: BLE001
                failures.append(
                    f"{device}/{compute_type}: {type(error).__name__}: {error}"
                )

    raise RuntimeError(
        "Unable to initialize faster-whisper. Tried: " + " | ".join(failures)
    )


def normalize_text(segments) -> str:
    parts = [segment.text.strip() for segment in segments if segment.text.strip()]
    return " ".join(parts).strip()


def main() -> int:
    args = parse_args()

    try:
        model, active_device, active_compute_type = load_model(args)
    except Exception as error:  # noqa: BLE001
        emit({"event": "log", "level": "error", "message": str(error)})
        return 1

    for line in sys.stdin:
        raw = line.strip()

        if not raw:
            continue

        try:
            request = json.loads(raw)
        except json.JSONDecodeError:
            emit(
                {
                    "event": "log",
                    "level": "warning",
                    "message": f"Invalid JSON request: {raw[:200]}",
                }
            )
            continue

        request_id = str(request.get("id", ""))
        action = request.get("action")

        if action != "transcribe" or not request_id:
            emit(
                {
                    "event": "log",
                    "level": "warning",
                    "message": "Unsupported request payload received",
                }
            )
            continue

        try:
            language = request.get("language") or None
            if language == "auto":
                language = None

            prompt = request.get("prompt") or None
            beam_size = max(1, int(request.get("beam_size", 5)))
            vad_filter = bool(request.get("vad_filter", False))
            audio_path = str(request["audio_path"])

            segments, info = model.transcribe(
                audio_path,
                language=language,
                initial_prompt=prompt,
                beam_size=beam_size,
                vad_filter=vad_filter,
                word_timestamps=False,
            )
            segments = list(segments)
            text = normalize_text(segments)

            emit(
                {
                    "id": request_id,
                    "ok": True,
                    "text": text,
                    "detected_language": getattr(info, "language", None),
                    "device": active_device,
                    "compute_type": active_compute_type,
                }
            )
        except Exception as error:  # noqa: BLE001
            emit(
                {
                    "id": request_id,
                    "ok": False,
                    "error": "".join(
                        traceback.format_exception_only(type(error), error)
                    ).strip(),
                }
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
