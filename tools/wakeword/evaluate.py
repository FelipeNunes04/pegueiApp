"""Evaluates an exported keyword .tflite the way the app uses it.

Each held-out test clip is placed in 3 s of boat-ish background at a given
SNR and streamed through the app's pipeline in 80 ms steps; the utterance
counts as detected if any step scores >= threshold (the app reports the first
one and then waits 1.5 s). Reported per SNR, for positives (detection rate)
and for held-out sound-alikes / other phrases (false trigger rate).

Usage: python -I evaluate.py --clips clips --models <assets dir> --keyword out/peguei.tflite
"""
import argparse
import os
from concurrent.futures import ProcessPoolExecutor

import numpy as np

import train as t

STEPS = 10  # how many 80 ms evaluation steps around the end of the utterance
_kw = None


def _init(models, keyword):
    global _kw
    from ai_edge_litert.interpreter import Interpreter

    t._init_worker(models)
    _kw = Interpreter(model_path=keyword)
    _kw.allocate_tensors()


def _score(feats):
    _kw.set_tensor(_kw.get_input_details()[0]["index"], feats[None].astype(np.float32))
    _kw.invoke()
    return float(_kw.get_tensor(_kw.get_output_details()[0]["index"])[0, 0])


def _job(args):
    path, snr, seed, pool_paths = args
    if t._pool is None:
        t._pool = [t.read_wav(p) for p in pool_paths]
    rng = np.random.default_rng(seed)
    n = t.T + STEPS * t.CHUNK
    bg = t.background(rng, n, t._pool)
    s = t.read_wav(path)
    s = s / (np.sqrt(np.mean(s ** 2)) + 1e-9)
    s = s[-(t.T - 2 * t.CHUNK):]
    end = t.T + 3 * t.CHUNK  # utterance ends 3 steps into the evaluated range
    audio = np.zeros(n)
    audio[end - len(s):end] = s
    audio += bg * 10 ** (-snr / 20)
    audio *= 10 ** (rng.uniform(-30, -6) / 20) * 32768 / (np.abs(audio).max() + 1e-9)
    audio = np.clip(audio, -32768, 32767).astype(np.int16).astype(np.float32)
    return [_score(t.stream_features(audio[k * t.CHUNK:k * t.CHUNK + t.T])) for k in range(STEPS + 1)]


def fires(scores, th, patience):
    """True if `patience` consecutive steps reach th (the app's rule)."""
    run = 0
    for s in scores:
        run = run + 1 if s >= th else 0
        if run >= patience:
            return True
    return False


def _val_scores(args):
    val_path, start, stop = args
    val = np.load(val_path, mmap_mode="r")
    return [_score(np.asarray(val[i:i + t.N_FEAT])) for i in range(start, stop)]


def fp_per_hour(scores, th, patience):
    """Triggers per hour; after one, the app ignores the next 1.5 s (19 steps)."""
    events, run, quiet_until = 0, 0, -1
    for i, s in enumerate(scores):
        run = run + 1 if s >= th else 0
        if run >= patience and i > quiet_until:
            events += 1
            quiet_until = i + 19
    return events / (len(scores) * 0.08 / 3600)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--clips", required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--keyword", required=True)
    ap.add_argument("--features", help="dir with validation_set_features.npy, for false triggers per hour")
    ap.add_argument("--workers", type=int, default=os.cpu_count())
    a = ap.parse_args()
    pool = t.listdir(os.path.join(a.clips, "negative", "train"))
    sets = {k: t.listdir(os.path.join(a.clips, k, "test")) for k in ("positive", "adversarial", "negative")}
    with ProcessPoolExecutor(a.workers, initializer=_init, initargs=(a.models, a.keyword)) as ex:
        if a.features:
            path = os.path.join(a.features, "validation_set_features.npy")
            n = len(np.load(path, mmap_mode="r")) - t.N_FEAT + 1
            bounds = np.linspace(0, n, 49).astype(int)
            val = np.concatenate(list(ex.map(_val_scores, [(path, b0, b1) for b0, b1 in zip(bounds[:-1], bounds[1:])])))
            for patience in (1, 2, 3):
                print(f"patience {patience}: false triggers/hour (0.3/0.5/0.7) "
                      + " ".join(f"{fp_per_hour(val, th, patience):.2f}" for th in (0.3, 0.5, 0.7)), flush=True)
        for snr in (20, 10, 5, 0):
            results = {kind: list(ex.map(_job, [(p, snr, i * 31 + snr, pool) for i, p in enumerate(paths)], chunksize=16))
                       for kind, paths in sets.items()}
            for patience in (1, 2, 3):
                row = [" ".join(f"{np.mean([fires(s, th, patience) for s in results[k]]):.3f}" for th in (0.3, 0.5, 0.7))
                       for k in sets]
                print(f"SNR {snr:2d} dB patience {patience} | detected (0.3/0.5/0.7) {row[0]} | "
                      f"sound-alike fp {row[1]} | phrases fp {row[2]}", flush=True)


if __name__ == "__main__":
    main()
