"""MedAtlas v2 Compliant Media & Subtitle Processor.

Compatibility decision vs xiapuyang/youtube-summary:
- BORROWED: >1h [HH:MM:SS] timestamp preservation and long-transcript chunking concept.
- EXCLUDED: global Skill auto-trigger, automatic yt-dlp downloads from URLs, Chrome cookie reading, Bilibili.
- LOCAL WHISPER RULE: faster-whisper runs ONLY when the user provides an authorized local audio/video file.
  Never claims transcription without media; never guesses lecture content from video titles.
"""

from __future__ import annotations

import re, os, subprocess, json, hashlib, math
from dataclasses import dataclass
from pathlib import Path
from typing import List, Optional


VALID_CAPTION_STATES = {
    "unchecked",
    "no_captions",
    "network_error",
    "permission_denied",
    "time_pending_review",
    "verified_by_user",
}


@dataclass
class TranscriptChunk:
    start_sec: float
    end_sec: float
    text: str
    confidence: Optional[float]
    needs_review: bool
    source: str


def parse_hms_to_seconds(ts: str) -> float:
    clean = ts.strip().replace(",", ".")
    parts = [float(p) for p in clean.split(":")]
    if len(parts) == 3:
        return max(0, (parts[0] * 3600 + parts[1] * 60 + parts[2]))
    if len(parts) == 2:
        return max(0, (parts[0] * 60 + parts[1]))
    raise ValueError(f"Unsupported timestamp: {ts}")


def parse_vtt_or_srt(raw_text: str) -> List[TranscriptChunk]:
    lines = raw_text.replace("\r\n", "\n").splitlines()
    pattern = re.compile(
        r"^(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}|\d{1,2}:\d{2}(?::\d{2})?)\s*-->\s*"
        r"(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}|\d{1,2}:\d{2}(?::\d{2})?)"
    )
    chunks: List[TranscriptChunk] = []
    i = 0
    while i < len(lines):
        m = pattern.match(lines[i].strip())
        if m:
            start_s = parse_hms_to_seconds(m.group(1))
            end_s = parse_hms_to_seconds(m.group(2))
            buf: List[str] = []
            i += 1
            while i < len(lines) and lines[i].strip():
                buf.append(re.sub(r"<[^>]+>", "", lines[i].strip()))
                i += 1
            joined = " ".join(buf).strip()
            if joined:
                chunks.append(
                    TranscriptChunk(
                        start_sec=start_s,
                        end_sec=end_s,
                        text=joined,
                        confidence=None,
                        needs_review=False,
                        source="manual_vtt_srt",
                    )
                )
        else:
            i += 1
    return chunks


def transcribe_authorized_local_media(
    local_media_path: Optional[str | Path],
    user_confirmed_authorized: bool = False,
    low_confidence_threshold: float = -0.65,
    checkpoint: Optional[Path] = None,
    control=None,
) -> dict:
    """Guardrailed entry point for Windows local faster-whisper transcription.

    Refuses execution when no real authorized local audio/video file exists,
    preventing fake transcripts or title-based hallucinations.
    """
    if not user_confirmed_authorized:
        return {
            "ok": False,
            "caption_status": "permission_denied",
            "reason": "未確認此本機音檔具備合法處理權限，已中止轉錄。",
            "segments": [],
        }

    if not local_media_path or not Path(local_media_path).is_file():
        return {
            "ok": False,
            "caption_status": "no_captions",
            "reason": "未提供有效本機音訊或影片檔案，絕不生成假逐字稿；請保留原片並使用手動時間點書籤。",
            "segments": [],
        }

    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError:
        return {
            "ok": False,
            "caption_status": "time_pending_review",
            "reason": "本機尚未安裝 faster-whisper（請依 Windows 硬體健檢結果選擇 CPU int8 或 CUDA 後安裝）。",
            "segments": [],
        }

    import numpy as np
    from opencc import OpenCC
    converter = OpenCC("s2twp")
    path = Path(local_media_path).resolve(strict=True)
    model_path = os.getenv("MEDATLAS_WHISPER_MODEL", "base")
    model = WhisperModel(model_path, device="cpu", compute_type="int8", cpu_threads=3, local_files_only=True)
    probe = subprocess.check_output(["ffprobe", "-v", "error", "-protocol_whitelist", "file",
        "-show_entries", "format=duration", "-of", "json", str(path)], timeout=30)
    duration = float(json.loads(probe)["format"]["duration"])
    if not 0 < duration < 86400:
        raise ValueError("duration")
    out, start, language = [], 0, "unknown"
    if checkpoint:
        with path.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if checkpoint.exists():
            saved = json.loads(checkpoint.read_text("utf8"))
            if saved["sha"] != digest:
                raise ValueError("checkpoint mismatch")
            out, start, language = saved["segments"], saved["next"], saved["language"]
    for offset in range(start, math.ceil(duration), 180):
        state = control() if control else None
        if state in ("pause", "cancel"):
            return {"ok": False, "caption_status": state, "segments": []}
        pcm = subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
            "-ss", str(offset), "-i", str(path), "-t", "180", "-map", "0:a:0", "-ac", "1", "-ar", "16000",
            "-f", "f32le", "-"], timeout=120, stderr=subprocess.DEVNULL)
        if not pcm:
            raise ValueError("empty audio")
        segments, info = model.transcribe(np.frombuffer(pcm, dtype="<f4"), beam_size=2,
            vad_filter=True, condition_on_previous_text=False)
        language = info.language
        for seg in segments:
            text = seg.text.strip()
            if not text:
                continue
            score = getattr(seg, "avg_logprob", -1.0)
            out.append({"start_sec": round(offset+seg.start,3), "end_sec": round(offset+seg.end,3),
                "text": converter.convert(text), "original": text, "confidence": round(float(score),3),
                "needs_review": True, "low_confidence": score < low_confidence_threshold,
                "source": "local_whisper_authorized"})
        if checkpoint:
            temp = checkpoint.with_suffix(".part")
            temp.write_text(json.dumps(dict(sha=digest, segments=out, next=offset+180, language=language)), "utf8")
            os.replace(temp, checkpoint)
    return {"ok": bool(out), "caption_status": "time_pending_review" if out else "no_captions",
            "language": language, "segments": out}
