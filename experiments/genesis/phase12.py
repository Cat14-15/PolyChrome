"""Genesis 12 isolated goal, execution, verification, repair, and memory loop."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import wave

import numpy as np
from PIL import Image, ImageDraw

import phase10 as video


def save_json(path, result):
    staged = path.with_suffix('.tmp')
    staged.write_text(json.dumps(result, indent=2), encoding='utf-8')
    staged.replace(path)


def encode(folder, name, frames, sound):
    target = folder / name
    with TemporaryDirectory(dir=folder) as tmp:
        raw = Path(tmp) / 'frames.rgb'
        raw.write_bytes(frames.tobytes())
        wav = Path(tmp) / 'sound.wav'
        with wave.open(str(wav), 'wb') as stream:
            stream.setparams((1, 2, video.RATE, 0, 'NONE', 'not compressed'))
            stream.writeframes(sound.astype('<i2').tobytes())
        video.ff('-y', '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size',
                 f'{video.W}x{video.H}', '-framerate', video.FPS, '-i', raw,
                 '-i', wav, '-c:v', 'libx264', '-crf', 16, '-pix_fmt', 'yuv420p',
                 '-c:a', 'aac', target)
    return target


def track(frames):
    red, green, blue = np.moveaxis(frames[:, 35:153].astype(np.int16), -1, 0)
    ball = (green - red > 65) & (blue - red > 70) & (blue > 150)
    cover = (red > 48) & (red < 91) & (green > 63) & (green < 106) & (blue > 90) & (blue < 130)
    wall = (red > 160) & (red - blue > 85) & (green > 85)
    contact = []
    visibility = []
    for i, (body, panel, boundary) in enumerate(zip(ball, cover, wall)):
        cols = np.flatnonzero(body.any(axis=0))
        if np.any(panel[:, 232:282].sum(axis=0) > 80):
            visibility.append('occluded')
        elif len(cols) and cols[0] <= 1:
            visibility.append('at_edge')
        elif len(cols) >= 15:
            visibility.append('visible')
            wall_cols = np.flatnonzero(boundary.sum(axis=0) > 60)
            if len(wall_cols) and cols[-1] >= wall_cols[0]-1:
                contact.append(i)
        else:
            visibility.append('unknown')
    # Edge tracking justifies a bounded absence only when there is an observed exit.
    for i, state in enumerate(visibility):
        if state == 'unknown' and i and visibility[i-1] in ('at_edge', 'offscreen'):
            visibility[i] = 'offscreen'
    return contact, visibility


def verify(path, goal):
    frames, audio = video.decode(path, 1)
    contacts, visibility = track(frames[0])
    sounds = [int(np.argmax(audio[0]))] if audio.max() > 1000 else []
    expected = [goal]
    errors = [key for key, values in [('contact', contacts), ('sound', sounds)]
              if values != expected]
    return dict(contacts=contacts, sounds=sounds, errors=errors, visibility=visibility)


def pulse(at):
    audio = np.zeros(video.N * video.S, dtype=np.int16)
    n = np.arange(3*video.S)
    start = at * video.S
    audio[start:start+len(n)] = 23000*np.sin(2*np.pi*880*n/video.RATE)*np.exp(-n/950)
    return audio


def clean_source(unity, folder, goal):
    if unity:
        pngs = [unity / f'{i:03}.png' for i in range(video.N)]
        frames = np.stack([np.asarray(Image.open(p).convert('RGB')) for p in pngs])
        if frames.shape != (video.N, video.H, video.W, 3):
            raise ValueError('Expected 60 PNG frames at 320x180')
        return frames
    trace = [(video.WALL-video.R-abs(t-goal)*5, 90) for t in range(video.N)]
    source = video.render([('hit', goal, False, trace)], folder)
    return video.decode(source, 1)[0][0].copy()


def restore_contact(frame):
    # Recover the missing pose from the previous image and a stationary wall.
    r, g, b = np.moveaxis(frame, -1, 0)
    ball = (r < 110) & (g > 160) & (b > 165)
    wall = np.flatnonzero(((r > 200) & (g > 110) & (b < 140)).sum(axis=0) > 60)
    y, x = np.where(ball)
    if not x.size or not wall.size:
        raise ValueError('Cannot locate ball or wall')
    dx = int(wall[0] - video.R - round((int(x.min())+int(x.max()))/2))
    if not 0 < dx <= video.R:
        raise ValueError('Outside local correction range')
    patch = frame[y, x].copy()
    frame[y, x] = frame[y, x.min()-1]
    frame[y, x+dx] = patch
    return dx


def attempt(folder, source, goal, memory, key, before_name, after_name):
    frames = source.copy()
    frames[goal] = frames[goal-1]
    bad_audio = pulse(goal+1)
    before = verify(encode(folder, before_name, frames, bad_audio), goal)
    signature = ','.join(before['errors'])
    strategy = 'repair both diagnosed tracks before verification'
    remembered = memory.get(key, {}).get(signature) == strategy
    stages = [before]
    # Work backward from required contact frame and synchronized pulse.
    dx = restore_contact(frames[goal]) if 'contact' in before['errors'] else 0
    if 'sound' in before['errors'] and not remembered:
        stages.append(verify(encode(folder, after_name, frames, bad_audio), goal))
    audio = pulse(goal) if 'sound' in before['errors'] else bad_audio
    stages.append(verify(encode(folder, after_name, frames, audio), goal))
    if stages[-1]['errors']:
        raise RuntimeError(f'Goal unmet after repair: {stages}')
    pose_error = None
    if key.startswith('v1/unity/'):
        pose_error = int(np.any(frames[goal] != source[goal], axis=2).sum())
        if pose_error:
            raise RuntimeError(f'Unexpected Unity pose difference: {pose_error} pixels')
    if before['errors']:
        memory.setdefault(key, {})[signature] = strategy
    changed_frames = int(np.any(frames != np.concatenate(
        (source[:goal], source[goal-1:goal], source[goal+1:])), axis=(1,2,3)).sum())
    return dict(initial=before, final=stages[-1], probe_errors=[s['errors'] for s in stages],
                verification_passes=len(stages), memory_hit=bool(remembered),
                edited_source_frames=changed_frames, shift_px=dx, pose_error_pixels=pose_error,
                edited_audio_samples=int((audio != bad_audio).sum()))


def verify_visibility(folder):
    frames = []
    for i in range(video.N):
        img = Image.new('RGB', (video.W, video.H), '#0c1424')
        pen = ImageDraw.Draw(img)
        x = 20-i*6 if i < 12 else 251
        pen.ellipse((x-10,80,x+10,100), fill='#29e1eb')
        if i >= 12:
            pen.rectangle((232,36,282,151), fill='#47516c')
        frames.append(np.asarray(img))
    source = encode(folder, 'visibility.mp4', np.stack(frames), np.zeros(video.N*video.S))
    states = verify(source, 30)['visibility']
    expected = {1:'visible', 3:'at_edge', 8:'offscreen', 12:'occluded'}
    errors = sum(states[i] != label for i, label in expected.items())
    assert errors == 0, states[:13]
    return dict(expected=expected, observed={i:states[i] for i in expected}, errors=errors)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--unity', type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    memory_file = args.output / 'memory.json'
    memory = json.loads(memory_file.read_text(encoding='utf-8')) if memory_file.exists() else {}
    goal = 30
    provenance = 'unity' if args.unity else 'phase10'
    key = f'v1/{provenance}/320x180/30fps/contact-and-impact@{goal}'
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        source = clean_source(args.unity, folder, goal)
        first = attempt(args.output, source, goal, memory, key, 'before.mp4', 'after.mp4')
        save_json(memory_file, memory)
        repeated = attempt(folder, source, goal, json.loads(memory_file.read_text(encoding='utf-8')),
                           key, 'before.mp4', 'after.mp4')
        assert repeated['memory_hit']
        result = dict(source=provenance, goal_frame=goal, first=first,
                      repeated=repeated, visibility=verify_visibility(folder))
    save_json(args.output / 'report.json', result)
    print(provenance, first['probe_errors'], repeated['probe_errors'], result['visibility'])


if __name__ == '__main__':
    main()
