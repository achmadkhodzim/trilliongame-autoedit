"""Render edl.json with FFmpeg (NVENC) and extract thumbnails."""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .edl import base_crop, zoom_crop
from .media import probe, run_ffmpeg, sdr_prefix
from .trim import all_words
from .vision import set_prop_times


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
# time -> {"blink", "smile", "jaw"} (0..1 each), or None where no face was found
Looks = Callable[[list[float]], dict[float, dict[str, float] | None]]


def _look_factor(look: dict[str, float] | None, cfg: dict[str, Any]) -> float:
    """How good the talent looks on a cover, 0..1.3: eyes open (looking down at the product
    half-closes them), a smile, the mouth not wide open mid-word. 1.0 when no face was read."""
    if not look:
        return 1.0
    ok, shut = cfg.get("blink_ok", 0.25), cfg.get("blink_closed", 0.55)
    eyes = min(1.0, max(0.0, (shut - look["blink"]) / (shut - ok)))
    f = (0.5 + 0.5 * eyes) * (1 + cfg.get("smile_weight", 0.3) * look["smile"])
    if look["jaw"] >= cfg.get("mouth_open", 0.5):
        f *= 1 - cfg.get("mouth_penalty", 0.15)
    return f


def _closed(look: dict[str, float] | None, cfg: dict[str, Any]) -> bool:
    return bool(look) and look["blink"] >= cfg.get("blink_closed", 0.55)


def _better_nearby(cands: list[dict[str, Any]], looks: Looks, cfg: dict[str, Any],
                   lo: float, hi: float, seen: dict[float, dict[str, float] | None]
                   ) -> dict[float, tuple[float, dict[str, float]]]:
    """For candidates caught with the eyes shut or half shut: the best-looking frame of the
    same moment (`nudge` seconds either way, kept inside lo..hi) with the eyes open, when it
    looks better. Original time -> (new time, its look)."""
    steps = [d for n in cfg.get("nudge", [0.2, 0.4]) for d in (n, -n)]
    tries = {c["t"]: [round(c["t"] + d, 2) for d in steps if lo <= c["t"] + d < hi]
             for c in cands}
    more = looks(sorted({t for ts in tries.values() for t in ts})) if tries else {}
    out = {}
    for t0, ts in tries.items():
        own = seen.get(t0)
        best, best_f = None, -1.0 if _closed(own, cfg) else _look_factor(own, cfg)
        for t in ts:
            lk = more.get(t)
            if lk and not _closed(lk, cfg) and _look_factor(lk, cfg) > best_f:
                best, best_f = (t, lk), _look_factor(lk, cfg)
        if best:
            out[t0] = best
    return out


def pick_thumbnail_times(products: dict[str, Any] | None, duration: float,
                         cfg: dict[str, Any], thr: float,
                         speech_end: float | None = None,
                         faces: FaceScores | None = None,
                         looks: Looks | None = None,
                         avoid: list[float] | tuple[float, ...] = (),
                         fill: bool = True) -> list[dict[str, Any]]:
    """Cover frames: the end pose first (when there is one), then the frames that show the
    product best, each from its own moment (`min_gap` apart), in time order.

    Frames where the product is only a prop on the table come last: in a lineup take every
    frame shows some product, but a cover needs the one the talent holds up. With `faces`
    (time -> face score), the best `face_pool` candidates are checked: frames where the
    talent's face is hidden (behind the product, turned away) come after the clear ones, and
    the clear ones rank by visibility x face score (a bottle over a cheek costs a little).
    With `looks`, a candidate caught mid-blink moves a moment later or earlier to open eyes
    (or goes to the back when there are none), and the rest rank by how the talent looks.

    `avoid`: moments already offered (Find other covers): nothing within `min_gap` of them.
    `fill`: when too few frames qualify, fill in evenly spread ones (off: return fewer)."""
    n = cfg["count"]
    gap = cfg["min_gap"]
    pose = None
    pool: list[dict[str, Any]] = []
    props: set[float] = set()

    def free(t: float) -> bool:
        return all(abs(t - a) >= gap for a in avoid)

    if products:
        props = set_prop_times(products)
        if not any(fr["vis"] >= thr and fr["t"] not in props for fr in products["frames"]):
            props = set()  # the product never leaves the table: nothing better to prefer
    if products and speech_end is not None and cfg.get("end_pose", True):
        taken = {fr["t"] for fr in products["frames"] if not free(fr["t"])}
        pose = end_pose_frame(products, duration, speech_end, cfg.get("pose_settle", 0.5), thr,
                              props | taken)
    if products:
        size = cfg.get("face_pool", 10) if faces else n
        ranked = sorted((fr for fr in products["frames"] if fr["vis"] >= thr and free(fr["t"])),
                        key=lambda x: (x["t"] in props, -x["vis"]))
        for fr in ranked:
            if len(pool) == size:
                break
            if all(abs(fr["t"] - c["t"]) >= gap for c in [*pool, *([pose] if pose else [])]):
                pool.append(fr)
    score: dict[float, float] = {}
    clear: set[float] = set()
    if faces and (pool or pose):
        score = faces([c["t"] for c in ([pose] if pose else []) + pool])
        face_min = cfg.get("face_min", 0.6)
        clear = {t for t, f in score.items() if f >= face_min}
        if clear and pose and pose["t"] not in clear:  # no clear face anywhere: says nothing
            pose = None
        pose = {**pose, "face": score.get(pose["t"])} if pose else None
        pool = [{**c, "face": score.get(c["t"])} for c in pool]
    shut: set[float] = set()
    if looks and (pool or pose):
        seen = looks([c["t"] for c in ([pose] if pose else []) + pool])
        half = cfg.get("nudge_from", 0.4)  # eyes half shut from here: look around the moment
        blink = [c for c in ([pose] if pose else []) + pool
                 if (seen.get(c["t"]) or {}).get("blink", 0.0) >= half]
        settle = cfg.get("pose_settle", 0.5)
        moved = _better_nearby([c for c in blink if c is not pose], looks, cfg,
                               0.0, duration - settle, seen)
        if pose and pose in blink:
            moved |= _better_nearby([pose], looks, cfg, (speech_end or 0) + settle,
                                    duration - settle, seen)

        def relook(c: dict[str, Any]) -> dict[str, Any]:
            if c["t"] in moved:
                t, lk = moved[c["t"]]
                return {**c, "t": t, "look": lk}
            lk = seen.get(c["t"])
            if _closed(lk, cfg):
                shut.add(c["t"])
            return {**c, "look": lk} if lk else c

        if pose:
            pose = relook(pose)
            if pose["t"] in shut:
                pose = None
        pool = [relook(c) for c in pool]
    if clear or shut or looks:
        # clear faces with open eyes first; among them a clearer face or a better look can
        # outweigh a bit of product
        pool = sorted(pool, key=lambda c: (
            bool(clear) and c["t"] not in clear and c.get("face", 1.0) < cfg.get("face_min", 0.6),
            c["t"] in shut,
            -c["vis"] * (c.get("face") if c.get("face") is not None else 1.0)
            * _look_factor(c.get("look"), cfg)))
    chosen = [pose] if pose else []
    for fr in pool:
        if len(chosen) == n:
            break
        if all(abs(fr["t"] - c["t"]) >= gap for c in chosen):
            chosen.append(fr)
    if fill and len(chosen) < n:  # fallback: spread evenly, marked as product-not-confirmed
        missing = n - len(chosen)
        for k in range(missing):
            t = duration * (k + 1) / (missing + 1)
            chosen.append({"t": round(t, 2), "vis": 0.0, "fallback": True})
    rest = sorted((c for c in chosen if c is not pose), key=lambda c: c["t"])
    return [pose, *rest] if pose else rest


def more_cover_picks(shown: list[dict[str, Any]], products: dict[str, Any] | None,
                     duration: float, cfg: dict[str, Any], thr: float,
                     speech_end: float | None = None, faces: FaceScores | None = None,
                     looks: Looks | None = None) -> list[dict[str, Any]]:
    """Find other covers: up to `more` new frames (never past `max_total` in all), each from a
    moment not offered yet; no end pose (it leads the first picks) and no filled-in frames."""
    room = min(cfg.get("more", 3), cfg.get("max_total", 12) - len(shown))
    if room <= 0:
        return []
    return pick_thumbnail_times(products, duration, {**cfg, "count": room, "end_pose": False},
                                thr, speech_end, faces, looks,
                                avoid=[s["t"] for s in shown], fill=False)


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
    return zoom_crop(base, info, z, (cx, (box[1] + box[3]) / 2), cfg.get("keep_top", 0.08))


def thumbnails(source: Path, info: dict[str, Any], products: dict[str, Any] | None,
               tpl: dict[str, Any], out_dir: Path, stem: str,
               speech_end: float | None = None,
               faces: FaceScores | None = None,
               looks: Looks | None = None) -> list[dict[str, Any]]:
    cfg = tpl["thumbnails"]
    out = tpl["output"]
    thr = tpl["detect"]["min_visibility"]
    picks = pick_thumbnail_times(products, info["duration"], cfg, thr, speech_end, faces, looks)
    return grab_thumbnails(source, info, picks, cfg, out, out_dir, stem)


def grab_thumbnails(source: Path, info: dict[str, Any], picks: list[dict[str, Any]],
                    cfg: dict[str, Any], out: dict[str, Any], out_dir: Path, stem: str,
                    start: int = 1) -> list[dict[str, Any]]:
    """Write the picked frames as <stem>_thumb<k>.jpg (k from `start`), punched in on the
    product, and describe them for thumbnails.json."""
    out_dir.mkdir(parents=True, exist_ok=True)
    res = []
    for k, fr in enumerate(picks, start):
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
                    **({"face": fr["face"]} if fr.get("face") is not None else {}),
                    **({"look": fr["look"]} if fr.get("look") else {})})
    return res
