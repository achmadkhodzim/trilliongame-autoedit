"""Render edl.json with FFmpeg (NVENC) and extract thumbnails."""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .edl import base_crop, zoom_crop
from .media import probe, run_ffmpeg, sdr_prefix
from .trim import all_words


def _rel(path: str | Path, start: Path) -> str:
    """Relative, forward-slash path: avoids drive-colon escaping inside filtergraphs."""
    try:
        return os.path.relpath(Path(path).resolve(), start).replace("\\", "/")
    except ValueError:  # different drive
        return str(Path(path).resolve()).replace("\\", "/").replace(":", "\\:")


SS = 2  # supersampling for the eased zoom: zoompan moves in whole input pixels


def video_chain(seg: dict[str, Any], base: dict[str, int] | None, W: int, H: int,
                fps: float) -> str:
    """Crop + scale filters for one segment (after the HDR prefix, before trim).

    A zoomed segment with `ramp` > 0 eases into its zoom like a pinch: it starts on the
    unzoomed frame and zooms toward the target crop with an ease-out curve, keeping the
    pinch point (the fixed point between the two crops) still on screen. Without a ramp
    (or an old EDL without base_crop) the zoomed crop is shown from the first frame."""
    c = seg["crop"]
    z, ramp = float(seg.get("zoom", 1.0)), float(seg.get("ramp", 0.0))
    if z <= 1.0001 or ramp <= 0 or not base:
        return (f"crop={c['w']}:{c['h']}:{c['x']}:{c['y']},"
                f"scale={W}:{H}:flags=lanczos,setsar=1,fps={fps}")
    iw, ih = W * SS, H * SS
    k = 1 - 1 / z  # x = anchor * (1 - 1/zoom) reaches the target crop at zoom = z
    ax = (c["x"] - base["x"]) / base["w"] * iw / k
    ay = (c["y"] - base["y"]) / base["h"] * ih / k
    n = max(1.0, ramp * fps)
    zoom = f"1+{z - 1:.4f}*(1-pow(1-min(on/{n:.2f},1),3))"
    return (f"crop={base['w']}:{base['h']}:{base['x']}:{base['y']},"
            f"scale={iw}:{ih}:flags=lanczos,setsar=1,fps={fps},"
            f"zoompan=z='{zoom}':x='{ax:.2f}*(1-1/zoom)':y='{ay:.2f}*(1-1/zoom)'"
            f":d=1:s={W}x{H}:fps={fps}")


def build_command(edl: dict[str, Any], tpl: dict[str, Any], workdir: Path,
                  out_path: Path, audio: str | Path | None = None) -> tuple[list[str], str]:
    """`audio`: a whole-take sound track with the same timing as the source (the cleaned
    voice); each cut then takes its sound from it instead of from the video."""
    out = tpl["output"]
    W, H, fps = out["width"], out["height"], edl["output"]["fps"]
    src = edl["source"]
    has_audio = edl["source_info"]["has_audio"]
    hdr = sdr_prefix(edl["source_info"])
    args: list[str] = []
    f: list[str] = []
    concat_in: list[str] = []
    n = 0
    k = 0  # next input index
    for seg in edl["segments"]:
        s, e = seg["src"]
        d = round(e - s, 3)
        args += ["-ss", f"{s:.3f}", "-t", f"{d:.3f}", "-i", src]
        vi = ai = k
        k += 1
        if audio and has_audio:
            args += ["-ss", f"{s:.3f}", "-t", f"{d:.3f}", "-i", str(audio)]
            ai = k
            k += 1
        f.append(f"[{vi}:v]{hdr}{video_chain(seg, edl.get('base_crop'), W, H, fps)},"
                 f"format=yuv420p,trim=duration={d},setpts=PTS-STARTPTS[v{n}]")
        fo = max(0.0, d - 0.015)
        if has_audio:
            f.append(f"[{ai}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                     f"atrim=duration={d},asetpts=PTS-STARTPTS,"
                     f"afade=t=in:d=0.01,afade=t=out:st={fo:.3f}:d=0.015[a{n}]")
        else:
            f.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={d}[a{n}]")
        concat_in.append(f"[v{n}][a{n}]")
        n += 1
        if seg["role"] == "hook" and edl.get("flash"):
            fl = edl["flash"]
            f.append(f"color=c=white:s={W}x{H}:r={fps}:d={fl},format=yuv420p,"
                     f"fade=t=out:st=0:d={fl}[v{n}]")
            f.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={fl}[a{n}]")
            concat_in.append(f"[v{n}][a{n}]")
            n += 1
    f.append(f"{''.join(concat_in)}concat=n={n}:v=1:a=1[vc][ac]")

    total = edl["duration"]
    cta = edl["cta"]
    vchain = "[vc]"
    if cta["enabled"] and cta["duration"] > 0:
        dim = tpl["cta"]["dim"]
        vchain += (f"tpad=stop_mode=clone:stop_duration={cta['duration']},"
                   f"drawbox=x=0:y=0:w=iw:h=ih:color=black@{dim}:t=fill:"
                   f"enable='gte(t,{cta['start']})',")
    if edl.get("captions"):
        fonts = tpl["captions"].get("fonts_dir")
        fd = f":fontsdir='{_rel(fonts, workdir)}'" if fonts else ""
        vchain += f"ass=filename='{edl['captions']}'{fd},"
    f.append(vchain + "format=yuv420p[vout]")

    achain = f"[ac]apad=whole_dur={total}"
    if out.get("loudnorm"):
        achain += ",loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000"
    if edl.get("bgm"):
        b = tpl["bgm"]
        bi = k
        args += ["-stream_loop", "-1", "-i", edl["bgm"]]
        fade_st = max(0.0, total - b["fade_out"])
        f.append(achain + ",asplit=2[voice][sc]")
        f.append(f"[{bi}:a]aformat=sample_rates=48000:channel_layouts=stereo,"
                 f"atrim=duration={total},volume={b['volume_db']}dB,"
                 f"afade=t=out:st={fade_st:.3f}:d={b['fade_out']}[bg]")
        f.append(f"[bg][sc]sidechaincompress=threshold=0.02:ratio={b['duck_ratio']}:"
                 f"attack=20:release=350[bgd]")
        f.append("[voice][bgd]amix=inputs=2:duration=first:normalize=0,"
                 "alimiter=limit=0.95[aout]")
    else:
        f.append(achain + "[aout]")

    graph = ";\n".join(f)
    args += [
        "-/filter_complex", "filter_graph.txt",
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", out["video_codec"], "-preset", out["nvenc_preset"], "-tune", "hq",
        "-rc", "vbr", "-cq", str(out["cq"]), "-b:v", "0", "-maxrate", out["max_bitrate"],
        "-bufsize", "32M", "-profile:v", "high", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", out["audio_bitrate"], "-movflags", "+faststart",
        "-t", f"{total:.3f}", str(out_path),
    ]
    return args, graph


def render(edl: dict[str, Any], tpl: dict[str, Any], workdir: Path,
           out_path: Path, audio: str | Path | None = None) -> dict[str, Any]:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    args, graph = build_command(edl, tpl, workdir, out_path, audio)
    (workdir / "filter_graph.txt").write_text(graph, encoding="utf-8")
    (workdir / "ffmpeg_args.txt").write_text(" ".join(args), encoding="utf-8")
    run_ffmpeg(["-v", "error", *args], cwd=workdir)
    info = probe(out_path)
    return {"path": str(out_path), "duration": round(info["duration"], 3),
            "width": info["width"], "height": info["height"],
            "size_mb": round(out_path.stat().st_size / 1e6, 2)}


def last_spoken(transcript: dict[str, Any]) -> float | None:
    """When the last word ends (stretched words clipped), or None when nothing was said."""
    words = all_words(transcript)
    return max(w["e"] for w in words) if words else None


def edit_end(edl: dict[str, Any]) -> float | None:
    """Where the kept speech ends in the take: the end of the last main segment (the hook
    may come from late in the take, so it does not count). None for an empty edit."""
    ends = [s["src"][1] for s in edl.get("segments") or [] if s.get("role") == "main"]
    return max(ends) if ends else None


def _iou(a: list[float], b: list[float]) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    inter = max(0.0, w) * max(0.0, h)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def set_prop_times(products: dict[str, Any], far: float = 20.0, iou: float = 0.6,
                   share: float = 0.05, table: float = 0.5) -> set[float]:
    """Frames whose product box is a prop standing on the table (a lineup of variants, a
    bottle on the desk): the box sits in the lower part of the frame (its top below `table`)
    and comes back at the same spot far apart in the take, in at least `share` of the frames.
    A product the talent holds up is raised to the face, even when it is held at the same
    spot all take long."""
    boxed = [fr for fr in products["frames"] if fr.get("box")]
    if not boxed:
        return set()
    props = set()
    for fr in boxed:
        if fr["box"][1] < table:
            continue
        same = sum(1 for g in boxed
                   if abs(g["t"] - fr["t"]) >= far and _iou(fr["box"], g["box"]) >= iou)
        if same >= share * len(boxed):
            props.add(fr["t"])
    return props


def end_pose_frame(products: dict[str, Any], duration: float, speech_end: float,
                   settle: float, thr: float,
                   skip: set[float] = frozenset()) -> dict[str, Any] | None:
    """The talent poses with the product after the last word: the frame there that shows
    the product best, skipping the first moments of the pose, the last half second and
    frames in `skip` (only a prop on the table shows there, nothing held up)."""
    tail = [fr for fr in products["frames"]
            if speech_end + settle <= fr["t"] < duration - settle and fr["vis"] >= thr
            and fr["t"] not in skip]
    if not tail:
        return None
    return {**max(tail, key=lambda x: x["vis"]), "end_pose": True}


FaceScores = Callable[[list[float]], dict[float, float]]


def pick_thumbnail_times(products: dict[str, Any] | None, duration: float,
                         cfg: dict[str, Any], thr: float,
                         speech_end: float | None = None,
                         faces: FaceScores | None = None) -> list[dict[str, Any]]:
    """Cover frames: the end pose first (when there is one), then the frames that show the
    product best, each from its own moment (`min_gap` apart), in time order.

    Frames where the product is only a prop on the table come last: in a lineup take every
    frame shows some product, but a cover needs the one the talent holds up. With `faces`
    (time -> face score), the best `face_pool` candidates are checked: frames where the
    talent's face is hidden (behind the product, turned away) come after the clear ones, and
    the clear ones rank by visibility x face score (a bottle over a cheek costs a little)."""
    n = cfg["count"]
    gap = cfg["min_gap"]
    pose = None
    pool: list[dict[str, Any]] = []
    props: set[float] = set()
    if products:
        props = set_prop_times(products)
        if not any(fr["vis"] >= thr and fr["t"] not in props for fr in products["frames"]):
            props = set()  # the product never leaves the table: nothing better to prefer
    if products and speech_end is not None and cfg.get("end_pose", True):
        pose = end_pose_frame(products, duration, speech_end, cfg.get("pose_settle", 0.5), thr,
                              props)
    if products:
        size = cfg.get("face_pool", 10) if faces else n
        ranked = sorted((fr for fr in products["frames"] if fr["vis"] >= thr),
                        key=lambda x: (x["t"] in props, -x["vis"]))
        for fr in ranked:
            if len(pool) == size:
                break
            if all(abs(fr["t"] - c["t"]) >= gap for c in [*pool, *([pose] if pose else [])]):
                pool.append(fr)
    if faces and (pool or pose):
        score = faces([c["t"] for c in ([pose] if pose else []) + pool])
        face_min = cfg.get("face_min", 0.6)
        clear = {t for t, f in score.items() if f >= face_min}
        if clear:  # no clear face anywhere (hands-only video): the check says nothing
            if pose and pose["t"] not in clear:
                pose = None
            # clear faces first; among them a clearer face can outweigh a bit of product
            pool = sorted(pool, key=lambda c: (c["t"] not in clear,
                                               -c["vis"] * score.get(c["t"], 0.0)))
        pose = {**pose, "face": score.get(pose["t"])} if pose else None
        pool = [{**c, "face": score.get(c["t"])} for c in pool]
    chosen = [pose] if pose else []
    for fr in pool:
        if len(chosen) == n:
            break
        if all(abs(fr["t"] - c["t"]) >= gap for c in chosen):
            chosen.append(fr)
    if len(chosen) < n:  # fallback: spread evenly, marked as product-not-confirmed
        missing = n - len(chosen)
        for k in range(missing):
            t = duration * (k + 1) / (missing + 1)
            chosen.append({"t": round(t, 2), "vis": 0.0, "fallback": True})
    rest = sorted((c for c in chosen if c is not pose), key=lambda c: c["t"])
    return [pose, *rest] if pose else rest


def thumb_crop(info: dict[str, Any], out_w: int, out_h: int, box: list[float] | None,
               cfg: dict[str, Any]) -> dict[str, int]:
    """Cover crop: punch in so the product reads clearly, centered on it across, but never
    past `max_zoom` and never cutting the top of the frame below `keep_top`, where the
    talent's head is (a product held at the chin must not crop the face)."""
    cx = (box[0] + box[2]) / 2 if box else 0.5
    base = base_crop(info, out_w, out_h, cx)
    if not box:
        return base
    bw = (box[2] - box[0]) * info["width"]
    z = min(cfg.get("max_zoom", 1.2), max(1.0, 0.55 * base["w"] / max(bw, 1)))
    crop = zoom_crop(base, info, z, (cx, (box[1] + box[3]) / 2))
    top = base["y"] + int(cfg.get("keep_top", 0.08) * base["h"]) // 2 * 2
    return {**crop, "y": min(crop["y"], top)}


def thumbnails(source: Path, info: dict[str, Any], products: dict[str, Any] | None,
               tpl: dict[str, Any], out_dir: Path, stem: str,
               speech_end: float | None = None,
               faces: FaceScores | None = None) -> list[dict[str, Any]]:
    cfg = tpl["thumbnails"]
    out = tpl["output"]
    thr = tpl["detect"]["min_visibility"]
    out_dir.mkdir(parents=True, exist_ok=True)
    res = []
    picks = pick_thumbnail_times(products, info["duration"], cfg, thr, speech_end, faces)
    for k, fr in enumerate(picks, 1):
        pose = fr.get("end_pose", False)
        box = None if pose else fr.get("box")  # the pose stays whole: face and product
        crop = thumb_crop(info, out["width"], out["height"], box, cfg)
        vf = (f"{sdr_prefix(info)}crop={crop['w']}:{crop['h']}:{crop['x']}:{crop['y']},"
              f"scale={out['width']}:{out['height']}:flags=lanczos")
        p = out_dir / f"{stem}_thumb{k}.jpg"
        run_ffmpeg(["-v", "error", "-ss", f"{fr['t']:.2f}", "-i", str(source), "-frames:v", "1",
                    "-vf", vf, "-q:v", str(cfg["quality"]), str(p)])
        res.append({"path": str(p), "t": fr["t"], "vis": fr["vis"],
                    "product_confirmed": not fr.get("fallback", False), "end_pose": pose,
                    **({"face": fr["face"]} if fr.get("face") is not None else {})})
    return res
