"""Trains the "Peguei!" openWakeWord classifier and exports peguei.tflite.

Inputs (see README.md):
  --clips     output of generate_clips.py
  --features  dir with openWakeWord's precomputed negatives
              (openwakeword_features_ACAV100M_2000_hrs_16bit.npy, validation_set_features.npy)
  --models    dir with melspectrogram.tflite + embedding_model.tflite (the app's assets)

Features are computed exactly as the app's WakeWordPipeline does at run time
(80 ms chunks, 1760-sample mel windows, x/10+2, 76-frame embedding windows),
so training and inference see the same numbers.

Augmentation is aimed at a phone on a boat: wind, outboard-motor hum, water,
other people talking, a range of mic levels and band limits, speed changes.
"""
import argparse
import os
import time
import wave
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

SR = 16_000
CHUNK = 1280
CONTEXT = 480
CHUNKS = 30  # 2.4 s per example: 1 context chunk + 13 to fill the 76-frame window + 16 feature frames
T = CHUNKS * CHUNK
N_FEAT = 16
MEL_WIN = 76


# ---------------------------------------------------------------- features
_mel = _emb = None


def _init_worker(models_dir):
    global _mel, _emb
    from ai_edge_litert.interpreter import Interpreter

    _mel = Interpreter(model_path=os.path.join(models_dir, "melspectrogram.tflite"))
    _mel.resize_tensor_input(0, [CHUNKS - 1, CHUNK + CONTEXT], strict=True)
    _mel.allocate_tensors()
    _emb = Interpreter(model_path=os.path.join(models_dir, "embedding_model.tflite"))
    _emb.resize_tensor_input(0, [N_FEAT, MEL_WIN, 32, 1], strict=True)
    _emb.allocate_tensors()


def _run(it, x):
    it.set_tensor(it.get_input_details()[0]["index"], x.astype(np.float32))
    it.invoke()
    return it.get_tensor(it.get_output_details()[0]["index"])


def stream_features(audio: np.ndarray) -> np.ndarray:
    """The last 16 feature vectors the app's streaming pipeline would hold after `audio` (T samples)."""
    windows = np.stack([audio[k * CHUNK - CONTEXT:(k + 1) * CHUNK] for k in range(1, CHUNKS)])
    mel = _run(_mel, windows).reshape(-1, 32) / 10 + 2  # (29*8, 32)
    buf = np.concatenate([np.ones((MEL_WIN, 32), np.float32), mel])
    ends = [len(buf) - 8 * i for i in range(N_FEAT - 1, -1, -1)]
    batch = np.stack([buf[e - MEL_WIN:e] for e in ends])[..., None]
    return _run(_emb, batch).reshape(N_FEAT, 96)


# ---------------------------------------------------------------- audio
def read_wav(path):
    with wave.open(path) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32)


def colored_noise(rng, n, exponent):
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / SR)
    f[0] = f[1]
    x = np.fft.irfft(spec / f ** (exponent / 2), n)
    return x / (np.std(x) + 1e-9)


def background(rng, n, speech_pool):
    """A mix of 1-2 boat-ish noises, unit RMS."""
    out = np.zeros(n)
    kinds = rng.choice(["white", "pink", "brown", "wind", "motor", "water", "babble"], size=rng.integers(1, 3), replace=False)
    t = np.arange(n) / SR
    for kind in kinds:
        if kind in ("white", "pink", "brown"):
            x = colored_noise(rng, n, {"white": 0, "pink": 1, "brown": 2}[kind])
        elif kind == "wind":
            x = sosfilt(butter(2, rng.uniform(200, 900), "low", fs=SR, output="sos"), colored_noise(rng, n, 1))
            gust = 0.4 + np.abs(np.sin(2 * np.pi * rng.uniform(0.15, 1.5) * t + rng.uniform(0, 6)))
            x *= gust + 0.6 * np.abs(colored_noise(rng, n, 2)) / 3
        elif kind == "motor":
            f0 = rng.uniform(25, 110) * (1 + 0.02 * np.sin(2 * np.pi * rng.uniform(0.2, 2) * t))
            phase = 2 * np.pi * np.cumsum(f0) / SR
            x = sum(rng.uniform(0.1, 1) / k * np.sin(k * phase + rng.uniform(0, 6)) for k in range(1, 14))
            x += 0.3 * sosfilt(butter(2, [300, 3000], "band", fs=SR, output="sos"), rng.standard_normal(n))
        elif kind == "water":
            x = sosfilt(butter(2, [400, 6000], "band", fs=SR, output="sos"), rng.standard_normal(n))
            env = np.convolve((rng.random(n) < 8 / SR).astype(float), np.exp(-np.arange(4000) / 600), "same")
            x *= 0.2 + env
        else:  # babble: other (non-keyword) speech
            x = np.zeros(n)
            for _ in range(rng.integers(1, 3)):
                s = speech_pool[rng.integers(len(speech_pool))]
                s = s[: n]
                start = rng.integers(0, max(1, n - len(s)))
                x[start:start + len(s)] += s / (np.std(s) + 1e-9)
        out += x / (np.sqrt(np.mean(x ** 2)) + 1e-9) * rng.uniform(0.3, 1.0)
    return out / (np.sqrt(np.mean(out ** 2)) + 1e-9)


def augment_speech(rng, x):
    r = rng.choice([0.88, 0.94, 1.0, 1.0, 1.06, 1.12])
    if r != 1.0:
        x = resample_poly(x, 100, int(round(100 * r)))
    if rng.random() < 0.25:  # small room / cabin reverb
        rt60 = rng.uniform(0.08, 0.45)
        k = np.arange(int(rt60 * SR))
        rir = rng.standard_normal(len(k)) * np.exp(-6.9 * k / (rt60 * SR))
        rir[0] = 1 / rng.uniform(0.3, 1.0)
        x = fftconvolve(x, rir)[: len(x) + len(k) // 4]
    if rng.random() < 0.5:  # phone mic / wind-guard band limits
        x = sosfilt(butter(2, [rng.uniform(60, 250), rng.uniform(3500, 7800)], "band", fs=SR, output="sos"), x)
    return x


def make_example(rng, clip, speech_pool, end_aligned):
    """One T-sample example: background + optional speech clip, at a random level."""
    bg = background(rng, T, speech_pool)
    if clip is None:
        audio = bg * 10 ** (rng.uniform(-60, -20) / 20) * 32768
    else:
        s = augment_speech(rng, clip)
        s = s / (np.sqrt(np.mean(s ** 2)) + 1e-9)
        if len(s) > T - 2 * CHUNK:
            s = s[-(T - 2 * CHUNK):]
        end = T - (rng.integers(0, 3200) if end_aligned else rng.integers(0, T - len(s) + 1))
        end = max(end, len(s))
        speech = np.zeros(T)
        speech[end - len(s):end] = s
        snr = rng.uniform(0, 3) if rng.random() < 0.1 else rng.uniform(3, 25)
        audio = speech + bg * 10 ** (-snr / 20)
        audio *= 10 ** (rng.uniform(-35, -3) / 20) * 32768 / (np.abs(audio).max() + 1e-9)
    return np.clip(audio, -32768, 32767).astype(np.int16).astype(np.float32)


_pool = None


def _job(args):
    global _pool
    path, seed, end_aligned, pool_paths = args
    if _pool is None:
        _pool = [read_wav(p) for p in pool_paths]
    rng = np.random.default_rng(seed)
    clip = read_wav(path) if path else None
    return stream_features(make_example(rng, clip, _pool, end_aligned)).astype(np.float16)


def build_set(paths, copies, end_aligned, seed, models, pool_paths, workers):
    jobs = [(p, seed * 1_000_003 + i * 7919 + c, end_aligned(c), pool_paths) for i, p in enumerate(paths) for c in range(copies)]
    with ProcessPoolExecutor(workers, initializer=_init_worker, initargs=(models,)) as ex:
        return np.stack(list(ex.map(_job, jobs, chunksize=32)))


def listdir(d):
    return sorted(os.path.join(d, f) for f in os.listdir(d) if f.endswith(".wav"))


# ---------------------------------------------------------------- model
def build_model(tf, width):
    L = tf.keras.layers
    return tf.keras.Sequential([
        L.Input((N_FEAT, 96)),
        L.Flatten(),
        L.Dense(width), L.LayerNormalization(epsilon=1e-5), L.ReLU(), L.Dropout(0.3),
        L.Dense(width), L.LayerNormalization(epsilon=1e-5), L.ReLU(), L.Dropout(0.3),
        L.Dense(1, activation="sigmoid"),
    ])


def fp_per_hour(model, val, thresholds):
    """openWakeWord's metric: sliding 16-frame windows over ~10.7 h of continuous speech/noise/music."""
    win = np.lib.stride_tricks.sliding_window_view(val, (N_FEAT, 96))[:, 0]
    scores = model.predict(win, batch_size=8192, verbose=0).ravel()
    hours = len(val) * 0.08 / 3600
    out = {}
    for th in thresholds:
        hits = np.flatnonzero(scores >= th)
        # Count events, not frames: hits within 1.5 s (the app's cooldown) are one trigger.
        events = 0
        last = -10**9
        for h in hits:
            if h - last > 19:
                events += 1
            last = h
        out[th] = events / hours
    return out


def export_tflite(tf, model):
    """Writes the network as plain ops (matmul, moments, relu, sigmoid) with
    the trained weights baked in. Converting the Keras model directly produced
    a .tflite that outputs NaN (Keras 3 + TF 2.22), so it is spelled out."""
    dense = [l for l in model.layers if isinstance(l, tf.keras.layers.Dense)]
    norms = [l for l in model.layers if isinstance(l, tf.keras.layers.LayerNormalization)]
    blocks = [(tf.constant(d.kernel.numpy()), tf.constant(d.bias.numpy()), tf.constant(n.gamma.numpy()), tf.constant(n.beta.numpy()))
              for d, n in zip(dense[:-1], norms)]
    k_out, b_out = tf.constant(dense[-1].kernel.numpy()), tf.constant(dense[-1].bias.numpy())

    @tf.function(input_signature=[tf.TensorSpec([1, N_FEAT, 96], tf.float32)])
    def serve(x):
        h = tf.reshape(x, [1, N_FEAT * 96])
        for k, b, g, be in blocks:
            h = tf.matmul(h, k) + b
            mean, var = tf.nn.moments(h, axes=[-1], keepdims=True)
            h = tf.nn.relu((h - mean) * tf.math.rsqrt(var + 1e-5) * g + be)
        return tf.sigmoid(tf.matmul(h, k_out) + b_out)

    return tf.lite.TFLiteConverter.from_concrete_functions([serve.get_concrete_function()]).convert()


def check_tflite(path, model, x):
    """The exported file must score like the Keras model, or the export is wrong."""
    from ai_edge_litert.interpreter import Interpreter

    it = Interpreter(model_path=path)
    it.allocate_tensors()
    i, o = it.get_input_details()[0]["index"], it.get_output_details()[0]["index"]
    got = []
    for row in x:
        it.set_tensor(i, row[None])
        it.invoke()
        got.append(float(it.get_tensor(o)[0, 0]))
    want = model.predict(x, verbose=0).ravel()
    diff = float(np.abs(np.array(got) - want).max())
    print(f"tflite vs keras max diff {diff:.2e}")
    assert np.isfinite(diff) and diff < 1e-3, "exported model does not match"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--clips", required=True)
    ap.add_argument("--features", required=True)
    ap.add_argument("--models", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--steps", type=int, default=30000)
    ap.add_argument("--max-neg-weight", type=float, default=60)
    ap.add_argument("--width", type=int, default=64)
    ap.add_argument("--acav-rows", type=int, default=3_000_000)
    ap.add_argument("--workers", type=int, default=os.cpu_count())
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    cache = os.path.join(a.out, "features.npz")

    if not os.path.exists(cache):
        t0 = time.time()
        pool = listdir(os.path.join(a.clips, "negative", "train")) + listdir(os.path.join(a.clips, "adversarial", "train"))
        sets = {}
        spec = {
            # name: (dir, copies, end-aligned?)
            "pos_train": ("positive/train", 12, lambda c: True),
            "adv_train": ("adversarial/train", 4, lambda c: c % 2 == 0),
            "neg_train": ("negative/train", 4, lambda c: c % 2 == 0),
            "pos_test": ("positive/test", 6, lambda c: True),
            "adv_test": ("adversarial/test", 3, lambda c: True),
            "neg_test": ("negative/test", 3, lambda c: False),
        }
        for i, (name, (d, copies, aligned)) in enumerate(spec.items()):
            sets[name] = build_set(listdir(os.path.join(a.clips, d)), copies, aligned, i + 1, a.models, pool, a.workers)
            print(f"{name}: {sets[name].shape} ({time.time() - t0:.0f}s)", flush=True)
        sets["bg_train"] = build_set([None] * 8000, 1, lambda c: False, 99, a.models, pool, a.workers)
        print(f"bg_train: {sets['bg_train'].shape} ({time.time() - t0:.0f}s)", flush=True)
        np.savez(cache, **sets)
    sets = dict(np.load(cache))

    acav_all = np.load(os.path.join(a.features, "openwakeword_features_ACAV100M_2000_hrs_16bit.npy"), mmap_mode="r")
    rng = np.random.default_rng(0)
    # Rows spread over the whole set: neighbouring rows are overlapping windows
    # of the same clip, so contiguous blocks would hold far fewer real sounds.
    rows = np.sort(rng.choice(len(acav_all), a.acav_rows, replace=False))
    acav = np.concatenate([acav_all[rows[i:i + 100_000]] for i in range(0, len(rows), 100_000)])
    val = np.load(os.path.join(a.features, "validation_set_features.npy")).astype(np.float32)
    print(f"acav sample {acav.shape} {acav.dtype}, validation {val.shape}", flush=True)

    import tensorflow as tf

    tf.keras.utils.set_random_seed(0)
    model = build_model(tf, a.width)
    sched = tf.keras.optimizers.schedules.CosineDecay(1e-3, a.steps, alpha=0.01)
    model.compile(tf.keras.optimizers.Adam(sched), loss="binary_crossentropy")

    pos, adv, neg, bg = sets["pos_train"], sets["adv_train"], sets["neg_train"], sets["bg_train"]
    best, best_score = None, -1
    for step in range(1, a.steps + 1):
        # Negatives weigh more as training goes (openWakeWord's trick for low false-positive rates).
        w_neg = 1 + (a.max_neg_weight - 1) * min(1, step / (0.6 * a.steps))
        parts = [
            (pos[rng.integers(len(pos), size=256)], 1, 1.0),
            (adv[rng.integers(len(adv), size=128)], 0, 2 * w_neg),
            (neg[rng.integers(len(neg), size=64)], 0, w_neg),
            (bg[rng.integers(len(bg), size=64)], 0, w_neg),
            (acav[rng.integers(len(acav), size=768)], 0, w_neg),
        ]
        x = np.concatenate([p[0] for p in parts]).astype(np.float32)
        y = np.concatenate([np.full(len(p[0]), p[1], np.float32) for p in parts])
        w = np.concatenate([np.full(len(p[0]), p[2], np.float32) for p in parts])
        loss = model.train_on_batch(x, y, sample_weight=w)
        if step % 1000 == 0 or step == a.steps:
            p = model.predict(sets["pos_test"].astype(np.float32), batch_size=4096, verbose=0).ravel()
            q = model.predict(sets["adv_test"].astype(np.float32), batch_size=4096, verbose=0).ravel()
            r = model.predict(sets["neg_test"].astype(np.float32), batch_size=4096, verbose=0).ravel()
            fph = fp_per_hour(model, val, [0.5])[0.5]
            recall = float((p >= 0.5).mean())
            # Recall on unseen voices, but only among models under ~1 false trigger/hour.
            score = recall - max(0.0, fph - 0.5) * 0.1 - float((q >= 0.5).mean()) * 0.5
            print(f"step {step} loss {float(loss):.4f} recall@0.5 {recall:.3f} adv_fp {float((q >= 0.5).mean()):.3f} "
                  f"neg_fp {float((r >= 0.5).mean()):.3f} fp/h {fph:.2f} score {score:.3f}", flush=True)
            if best is None or (step >= a.steps // 4 and score > best_score):
                best_score, best = score, model.get_weights()
    model.set_weights(best)

    print("final (best checkpoint):")
    p = model.predict(sets["pos_test"].astype(np.float32), batch_size=4096, verbose=0).ravel()
    q = model.predict(sets["adv_test"].astype(np.float32), batch_size=4096, verbose=0).ravel()
    fph = fp_per_hour(model, val, [0.3, 0.5, 0.7])
    for th in (0.3, 0.5, 0.7):
        print(f"  threshold {th}: recall(unseen voices) {(p >= th).mean():.3f}  sound-alike fp {(q >= th).mean():.3f}  fp/h {fph[th]:.2f}")

    model.save_weights(os.path.join(a.out, "peguei.weights.h5"))
    path = os.path.join(a.out, "peguei.tflite")
    with open(path, "wb") as f:
        f.write(export_tflite(tf, model))
    check_tflite(path, model, np.concatenate([sets["pos_test"], sets["adv_test"]])[:512].astype(np.float32))
    print("wrote", path, os.path.getsize(path), "bytes")


if __name__ == "__main__":
    main()
