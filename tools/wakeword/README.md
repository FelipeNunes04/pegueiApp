# Training the "Peguei!" wake word

Produces `peguei.tflite`, the keyword classifier the app's openWakeWord
pipeline runs (see DECISIONS.md "Voice command"). Everything runs locally on
a Mac: no paid service and no recordings of real people. The training data is
synthetic speech plus openWakeWord's public negative features.

## Setup (once)

Python 3.11, in a scratch folder (`<scratch>`) outside the repo (about 20 GB of data):

```bash
python3.11 -m venv venv
./venv/bin/pip install ai-edge-litert numpy scipy piper-tts soundfile tensorflow

# Negative features (openWakeWord, CC BY-NC-SA 4.0 data, used only for training):
mkdir -p data && cd data
curl -LO https://huggingface.co/datasets/davidscripka/openwakeword_features/resolve/main/openwakeword_features_ACAV100M_2000_hrs_16bit.npy   # 17 GB
curl -LO https://huggingface.co/datasets/davidscripka/openwakeword_features/resolve/main/validation_set_features.npy
cd ..

# pt_BR Piper voices (.onnx + .onnx.json) from https://huggingface.co/rhasspy/piper-voices, tree pt/pt_BR:
# cadu/medium, edresson/low, faber/medium, jeff/medium, and en/en_US/libritts_r/medium -> ./voices/
```

The macOS pt-BR voices (Luciana, Eddy, Flo, ...) ship with the system.

## Run

```bash
./venv/bin/python -I <repo>/tools/wakeword/generate_clips.py --voices voices --out clips      # ~16k clips, ~20 min
./venv/bin/python -I <repo>/tools/wakeword/train.py --clips clips --features data \
    --models <repo>/android/app/src/main/assets/wakeword --out out
cp out/peguei.tflite <repo>/android/app/src/main/assets/wakeword/
cp out/peguei.tflite <repo>/ios/Peguei/WakeWord/
```

`train.py` caches the computed features in `out/features.npz`. Delete that
file after changing the clips or the augmentation. The shipped model used
`--width 128 --steps 60000`.

Then measure the exported file the way the app runs it (streaming, patience,
per noise level):

```bash
cd <repo>/tools/wakeword && <scratch>/venv/bin/python evaluate.py --clips <clips> \
    --models <repo>/android/app/src/main/assets/wakeword --keyword <out>/peguei.tflite --features <data>
```

## What it measures

- **recall (unseen voices)**: share of augmented "Peguei!" clips from the two held-out voices (`HELD_OUT` in `generate_clips.py`) that reach the threshold.
- **sound-alike fp**: share of held-out sound-alike words ("cheguei", "paguei", "pegue", ...) that trigger.
- **fp/h**: false triggers per hour over openWakeWord's ~10.7 h validation set (speech, music, noise). A trigger is counted once per 1.5 s, the app's cooldown.
- `evaluate.py` adds the app's view: each held-out clip in 3 s of noise at 20/10/5/0 dB SNR, streamed in 80 ms steps, detected if `patience` consecutive steps pass the threshold (the app uses 2).

Synthetic voices are not real fishermen in wind. The real test is on a phone.

## Adding real audio

- **Real `"Peguei!"` recordings**: place 16 kHz mono WAV files in `clips/positive/train/`.
- **Real false-trigger audio**: take the first seconds of clips that started by themselves and extract 1-2 s around the trigger to `clips/adversarial/train/` as 16 kHz mono WAV:

```bash
ffmpeg -i clip.mp4 -vn -ac 1 -ar 16000 -t 2 clips/adversarial/train/false_01.wav
```

Delete `out/features.npz` before re-running `train.py` so the new clips are included.
