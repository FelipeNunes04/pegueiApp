"""Synthesises the "Peguei!" training clips with local TTS (no network).

Voices: the pt-BR (and one pt-PT) voices of macOS `say`, and the four pt_BR
Piper voices (https://huggingface.co/rhasspy/piper-voices). Two voices are
held out entirely for testing (HELD_OUT), so the test numbers measure voices
the model never heard.

Writes 16 kHz mono PCM16 WAVs, silence-trimmed, to
  <out>/{positive,adversarial,negative}/{train,test}/*.wav

Usage: python -I generate_clips.py --voices <dir with piper .onnx> --out <dir>
"""
import argparse
import itertools
import os
import subprocess
import tempfile
import wave
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from scipy.signal import resample_poly

SAY_VOICES = [
    "Luciana", "Joana",
    "Eddy (Portuguese (Brazil))", "Flo (Portuguese (Brazil))", "Grandma (Portuguese (Brazil))",
    "Grandpa (Portuguese (Brazil))", "Reed (Portuguese (Brazil))", "Rocko (Portuguese (Brazil))",
    "Sandy (Portuguese (Brazil))", "Shelley (Portuguese (Brazil))",
]
PIPER_VOICES = ["pt_BR-cadu-medium", "pt_BR-edresson-low", "pt_BR-faber-medium", "pt_BR-jeff-medium"]
# Speaker diversity: the 904-speaker English LibriTTS-R Piper model, fed the
# pt-BR *phonemes* (from the pt_BR voice's phonemizer), so it says the
# Portuguese word with many different voices. Speakers >= LIBRITTS_TEST_FROM
# are held out for testing.
LIBRITTS = "en_US-libritts_r-medium"
PHONEMIZER = "pt_BR-faber-medium"
LIBRITTS_TEST_FROM = 800
HELD_OUT = {"Flo (Portuguese (Brazil))", "pt_BR-jeff-medium"}

POSITIVE = [
    "Peguei!", "Peguei.", "peguei", "Peguei!!", "Pe-guei!", "Pegueei!",
    "Opa, peguei!", "Aí, peguei!", "Isso, peguei!", "Olha, peguei!", "Eita, peguei!",
]

# Sound-alikes the model must NOT fire on.
ADVERSARIAL = [
    "pegue", "peguem", "pegou", "pegar", "pegamos", "pegando", "pegue isso", "pegada",
    "pequei", "pequeno", "peixe", "peixes", "pegajoso", "pelego", "pelé", "pegasus",
    "segue", "segui", "seguei", "chegue", "cheguei", "joguei", "neguei", "entreguei",
    "liguei", "paguei", "apaguei", "carreguei", "naveguei", "esfreguei", "empreguei",
    "pagou", "pagar", "pague", "peguinha", "pé", "pega", "pega aí", "pega ele",
    "beguei", "begue", "meguei", "peque", "dei", "eu sei", "tá bom", "pois é",
    "pequi", "Pegaso", "pegou não", "quase pegou", "perdi", "puxei", "fisguei",
    "peeeei", "peeee", "peeei", "pêêê", "eeei", "eei", "pera aí", "peraí",
    "olha o peixe", "é peixe", "peixão", "pegou peixe", "pesquei", "pesquei um",
    "pescou", "pescamos", "pesca", "pescaria", "eita", "hein", "ei",
    "beleza", "pesado", "presta atenção",
]

NEGATIVE = [
    "Olha o tamanho desse peixe!", "Puxa, puxa, puxa!", "Solta a linha devagar.",
    "Tá fisgado, segura firme.", "Que dia bonito pra pescar.", "Passa o puçá aqui.",
    "A isca acabou, me dá outra.", "O motor tá falhando de novo.", "Vamos mais pra perto da margem.",
    "Ele escapou, que raiva!", "Grava isso aí, grava!", "Esse é o maior do dia.",
    "Liga a câmera, rápido.", "Hoje o rio tá cheio.", "Cadê o alicate?",
    "Joga mais pra lá, perto da pedra.", "Tá batendo, tá batendo!", "Recolhe a linha.",
    "Esse tucunaré é dos grandes.", "Bora voltar, já tá escurecendo.", "Tira uma foto minha.",
    "A carretilha travou.", "Me passa a água, por favor.", "Que fisgada!",
    "Tá vindo, tá vindo!", "Calma, cansa ele primeiro.", "Solta, solta ele no rio.",
    "Pega o barco ali.", "Pega a vara pra mim.", "Pegaram muito peixe ontem.",
    "Eu sei, eu sei, calma.", "Vento forte hoje, hein.", "Bom dia, tudo certo?",
    "Um, dois, três, quatro, cinco.", "Ninguém pegou nada até agora.", "Acho que vai chover.",
    "Segue reto que eu te alcanço.", "Cheguei agora no pesqueiro.", "Paguei caro nessa isca.",
    "Joguei a tarrafa e não veio nada.", "Liguei pro pessoal, tão vindo.", "Peixe bom é peixe grande.",
]

SAY_RATES = [140, 170, 200, 230, 260, 290]
SAY_PITCHES = [None, 38, 48, 58]  # [[pbas]]; ignored by some voices, harmless
PIPER_LENGTH = [0.75, 0.9, 1.0, 1.15, 1.3]
PIPER_NOISE = [(0.4, 0.5), (0.667, 0.8), (0.9, 1.1)]

SR = 16_000


def trim(x: np.ndarray) -> np.ndarray:
    """Cut leading/trailing silence (20 ms frames below -45 dB of the peak), keep 30 ms margins."""
    if x.size == 0:
        return x
    f = 320
    n = len(x) // f
    if n == 0:
        return x
    rms = np.sqrt((x[: n * f].astype(np.float64).reshape(n, f) ** 2).mean(axis=1) + 1e-9)
    on = np.where(rms > rms.max() * 10 ** (-45 / 20))[0]
    if on.size == 0:
        return x
    a = max(0, on[0] * f - 480)
    b = min(len(x), (on[-1] + 1) * f + 480)
    return x[a:b]


def write_wav(path: str, x: np.ndarray):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(x.astype(np.int16).tobytes())


def read_wav(path: str) -> np.ndarray:
    with wave.open(path) as w:
        assert w.getframerate() == SR and w.getnchannels() == 1
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)


def slug(s: str) -> str:
    return "".join(c if c.isalnum() else "_" for c in s.split(" (")[0]).strip("_")[:24]


def say_job(args):
    voice, text, rate, pitch, path = args
    if os.path.exists(path):
        return
    prefix = f"[[pbas {pitch}]] " if pitch else ""
    with tempfile.TemporaryDirectory() as tmp:
        raw = os.path.join(tmp, "a.wav")
        subprocess.run(["say", "-v", voice, "-r", str(rate), "-o", raw, f"--data-format=LEI16@{SR}", prefix + text],
                       check=True, capture_output=True)
        with wave.open(raw) as w:
            x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    x = trim(x)
    if x.size > SR // 10:
        write_wav(path, x)


_piper = {}


def _voice(path):
    from piper import PiperVoice

    return _piper.get(path) or _piper.setdefault(path, PiperVoice.load(path))


def libritts_job(args):
    """pt-BR phonemes through the multi-speaker English model."""
    from piper import SynthesisConfig

    voices_dir, text, speaker, length, (noise, noise_w), path = args
    if os.path.exists(path):
        return
    pt = _voice(os.path.join(voices_dir, PHONEMIZER + ".onnx"))
    en = _voice(os.path.join(voices_dir, LIBRITTS + ".onnx"))
    known = en.config.phoneme_id_map
    parts = []
    for sentence in pt.phonemize(text):
        # Diphthong tokens like "eɪ" exist in the pt map but not the en one: split them.
        phonemes = [c for p in sentence for c in ([p] if p in known else list(p)) if c in known]
        cfg = SynthesisConfig(speaker_id=speaker, length_scale=length, noise_scale=noise, noise_w_scale=noise_w)
        parts.append(np.asarray(en.phoneme_ids_to_audio(en.phonemes_to_ids(phonemes), cfg), dtype=np.float32))
    audio = np.concatenate(parts)
    if np.abs(audio).max() <= 1.5:  # float output in [-1, 1]
        audio = audio / (np.abs(audio).max() + 1e-9) * 0.9 * 32767
    x = resample_poly(audio, SR, en.config.sample_rate)
    x = trim(np.clip(x, -32768, 32767).astype(np.int16))
    if x.size > SR // 10:
        write_wav(path, x)


def piper_job(args):
    from piper import PiperVoice, SynthesisConfig

    voice_path, text, length, (noise, noise_w), path = args
    if os.path.exists(path):
        return
    voice = _piper.get(voice_path) or _piper.setdefault(voice_path, PiperVoice.load(voice_path))
    cfg = SynthesisConfig(length_scale=length, noise_scale=noise, noise_w_scale=noise_w)
    audio = np.concatenate([c.audio_int16_array for c in voice.synthesize(text, syn_config=cfg)])
    rate = voice.config.sample_rate
    x = resample_poly(audio.astype(np.float32), SR, rate) if rate != SR else audio.astype(np.float32)
    x = trim(np.clip(x, -32768, 32767).astype(np.int16))
    if x.size > SR // 10:
        write_wav(path, x)


def jobs(kind, texts, out, voices_dir, say_combos, piper_combos):
    say, piper = [], []
    for t_i, text in enumerate(texts):
        for voice in SAY_VOICES:
            split = "test" if voice in HELD_OUT else "train"
            for rate, pitch in say_combos:
                p = os.path.join(out, kind, split, f"say_{slug(voice)}_{t_i}_{rate}_{pitch or 0}.wav")
                say.append((voice, text, rate, pitch, p))
        for voice in PIPER_VOICES:
            split = "test" if voice in HELD_OUT else "train"
            for length, noise in piper_combos:
                p = os.path.join(out, kind, split, f"piper_{voice}_{t_i}_{length}_{noise[0]}.wav")
                piper.append((os.path.join(voices_dir, voice + ".onnx"), text, length, noise, p))
    return say, piper


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--voices", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--workers", type=int, default=os.cpu_count())
    a = ap.parse_args()
    for kind, split in itertools.product(["positive", "adversarial", "negative"], ["train", "test"]):
        os.makedirs(os.path.join(a.out, kind, split), exist_ok=True)

    full_say = list(itertools.product(SAY_RATES, SAY_PITCHES))
    full_piper = list(itertools.product(PIPER_LENGTH, PIPER_NOISE))
    light_say = list(itertools.product([150, 200, 260], [None, 52]))
    light_piper = list(itertools.product([0.85, 1.0, 1.2], [(0.667, 0.8)]))

    say, piper = [], []
    for kind, texts, sc, pc in [
        ("positive", POSITIVE, full_say, full_piper),
        ("adversarial", ADVERSARIAL, light_say, light_piper),
        ("negative", NEGATIVE, light_say, light_piper),
    ]:
        s, p = jobs(kind, texts, a.out, a.voices, sc, pc)
        say += s
        piper += p
    libri = []
    rng = np.random.default_rng(0)
    for kind, texts, per_speaker, speakers in [
        ("positive", POSITIVE, 3, range(904)),
        ("adversarial", ADVERSARIAL, 3, rng.choice(904, 450, replace=False)),
        ("negative", NEGATIVE, 1, rng.choice(904, 450, replace=False)),
    ]:
        for spk in speakers:
            split = "test" if spk >= LIBRITTS_TEST_FROM else "train"
            for t_i in rng.choice(len(texts), per_speaker, replace=False):
                length = float(rng.choice(PIPER_LENGTH))
                noise = PIPER_NOISE[rng.integers(len(PIPER_NOISE))]
                p = os.path.join(a.out, kind, split, f"libri_{spk}_{t_i}_{length}.wav")
                libri.append((a.voices, texts[t_i], int(spk), length, noise, p))
    print(f"say clips: {len(say)}, piper clips: {len(piper)}, libritts clips: {len(libri)}", flush=True)
    with ProcessPoolExecutor(a.workers) as ex:
        list(ex.map(say_job, say, chunksize=8))
        print("say done", flush=True)
        list(ex.map(piper_job, piper, chunksize=8))
        print("piper done", flush=True)
        list(ex.map(libritts_job, libri, chunksize=8))
        print("libritts done", flush=True)
    for kind, split in itertools.product(["positive", "adversarial", "negative"], ["train", "test"]):
        print(kind, split, len(os.listdir(os.path.join(a.out, kind, split))))


if __name__ == "__main__":
    main()
