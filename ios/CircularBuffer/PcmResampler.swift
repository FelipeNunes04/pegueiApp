import AudioToolbox
import Foundation

/// Streaming mono Int16 resampler, arbitrary ratio, windowed-sinc. Swift port
/// of android/.../voice/PcmResampler.kt -- keep the two in step.
///
/// The capture session's audio arrives at whatever rate the route gives
/// (44.1/48 kHz, sometimes 16/24 kHz on Bluetooth) and openWakeWord only takes
/// 16 kHz. The wake word must reuse that capture rather than start a second
/// audio input (DECISIONS.md "Voice command"). Plain linear interpolation
/// would fold wind/motor noise above 8 kHz back into the speech band, so each
/// output sample is a low-passed sinc interpolation instead, from a kernel
/// precomputed for `phases` fractional offsets (no trig at runtime). State
/// carries over between `process` calls, so chunk boundaries don't click.
///
/// Not thread-safe: one instance per consumer queue.
final class PcmResampler {
    static let phases = 128

    let inputRate: Int
    let outputRate: Int
    private let halfTaps: Int
    private let taps: Int
    private let step: Double
    private let passthrough: Bool
    private let kernel: [Float]

    private var history: [Float] = []
    private var position: Double = 0

    init(inputRate: Int, outputRate: Int, halfTaps: Int = 16) {
        precondition(inputRate > 0 && outputRate > 0 && halfTaps > 0)
        self.inputRate = inputRate
        self.outputRate = outputRate
        self.halfTaps = halfTaps
        taps = 2 * halfTaps
        step = Double(inputRate) / Double(outputRate)
        passthrough = inputRate == outputRate

        let cutoff = outputRate < inputRate ? 0.95 * Double(outputRate) / Double(inputRate) : 1.0
        var table = [Float](repeating: 0, count: (Self.phases + 1) * 2 * halfTaps)
        for phase in 0...Self.phases {
            let frac = Double(phase) / Double(Self.phases)
            var weights = [Double](repeating: 0, count: 2 * halfTaps)
            for i in 0..<(2 * halfTaps) {
                let d = Double(i - halfTaps + 1) - frac
                guard abs(d) < Double(halfTaps) else { continue }
                let x = cutoff * d
                let sinc = x == 0 ? 1.0 : sin(Double.pi * x) / (Double.pi * x)
                let window = 0.5 + 0.5 * cos(Double.pi * d / Double(halfTaps))
                weights[i] = cutoff * sinc * window
            }
            // Unity DC gain per phase, so a constant input stays constant.
            let sum = weights.reduce(0, +)
            for i in 0..<(2 * halfTaps) {
                table[phase * 2 * halfTaps + i] = Float(sum != 0 ? weights[i] / sum : weights[i])
            }
        }
        kernel = table
        reset()
    }

    func reset() {
        history = [Float](repeating: 0, count: halfTaps - 1)
        position = Double(halfTaps - 1)
    }

    /// Returns the output produced so far; the rest needs more look-ahead and
    /// comes out of a later call.
    func process(_ input: [Int16]) -> [Int16] {
        if passthrough { return input }
        history.reserveCapacity(history.count + input.count)
        for sample in input { history.append(Float(sample)) }

        var out: [Int16] = []
        out.reserveCapacity(Int(Double(input.count) / step) + 2)
        kernel.withUnsafeBufferPointer { k in
            history.withUnsafeBufferPointer { h in
                while true {
                    let base = Int(position.rounded(.down))
                    if base + halfTaps >= h.count { break }
                    let phase = Int(((position - Double(base)) * Double(Self.phases)).rounded())
                    let kOffset = phase * taps
                    let start = base - halfTaps + 1
                    var acc: Float = 0
                    for i in 0..<taps { acc += h[start + i] * k[kOffset + i] }
                    out.append(Self.clampToInt16(acc))
                    position += step
                }
            }
        }

        let keepFrom = min(max(Int(position.rounded(.down)) - halfTaps + 1, 0), history.count)
        if keepFrom > 0 {
            history.removeFirst(keepFrom)
            position -= Double(keepFrom)
        }
        return out
    }

    static func clampToInt16(_ value: Float) -> Int16 {
        let rounded = value.rounded()
        if rounded >= Float(Int16.max) { return Int16.max }
        if rounded <= Float(Int16.min) { return Int16.min }
        return Int16(rounded)
    }
}

/// Cuts a sample stream into the wake word's fixed-size frames (80 ms), carrying the
/// remainder between calls.
final class FrameAssembler {
    let frameLength: Int
    private var frame: [Int16] = []

    init(frameLength: Int) {
        precondition(frameLength > 0)
        self.frameLength = frameLength
        frame.reserveCapacity(frameLength)
    }

    func reset() {
        frame.removeAll(keepingCapacity: true)
    }

    func push(_ samples: [Int16], onFrame: ([Int16]) -> Void) {
        var offset = 0
        while offset < samples.count {
            let n = min(frameLength - frame.count, samples.count - offset)
            frame.append(contentsOf: samples[offset..<(offset + n)])
            offset += n
            if frame.count == frameLength {
                onFrame(frame)
                frame.removeAll(keepingCapacity: true)
            }
        }
    }
}

/// The score stays above the threshold for several consecutive 80 ms frames
/// of one utterance, and JS toggles recording on every event -- a double fire
/// would start and immediately stop a clip.
struct DetectionCooldown {
    let cooldown: TimeInterval
    private var lastAcceptedAt: TimeInterval?

    init(cooldown: TimeInterval) {
        self.cooldown = cooldown
    }

    mutating func accept(now: TimeInterval) -> Bool {
        if let lastAcceptedAt, now - lastAcceptedAt < cooldown { return false }
        lastAcceptedAt = now
        return true
    }
}

/// A keyword fires only after `patience` consecutive 80 ms scores at or above
/// the threshold. Same as PatienceGate in PcmResampler.kt.
struct PatienceGate {
    let patience: Int
    private var runs: [Int] = []

    init(patience: Int) {
        self.patience = patience
    }

    mutating func reset() {
        runs = runs.map { _ in 0 }
    }

    /// Returns the keyword index that just fired, or nil.
    mutating func update(_ scores: [Float], threshold: Float) -> Int? {
        if runs.count != scores.count { runs = Array(repeating: 0, count: scores.count) }
        var fired: Int?
        for i in scores.indices {
            runs[i] = scores[i] >= threshold ? runs[i] + 1 : 0
            if runs[i] >= patience, fired.map({ scores[i] > scores[$0] }) ?? true { fired = i }
        }
        if let fired { runs[fired] = 0 }
        return fired
    }
}

enum PcmConversion {
    /// Linear PCM from AVCaptureAudioDataOutput -> mono Int16. Handles 16-bit
    /// signed integer and 32-bit float, interleaved or not, any channel count
    /// (averaged). Nil for anything else (compressed, big-endian, 24-bit).
    static func monoInt16(from data: Data, format asbd: AudioStreamBasicDescription) -> [Int16]? {
        guard asbd.mFormatID == kAudioFormatLinearPCM,
              asbd.mFormatFlags & kAudioFormatFlagIsBigEndian == 0 else { return nil }
        let channels = Int(max(asbd.mChannelsPerFrame, 1))
        let isFloat = asbd.mFormatFlags & kAudioFormatFlagIsFloat != 0
        let nonInterleaved = asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved != 0
        let bytesPerSample = Int(asbd.mBitsPerChannel / 8)
        guard (isFloat && bytesPerSample == 4) || (!isFloat && bytesPerSample == 2) else { return nil }

        let totalSamples = data.count / bytesPerSample
        let frames = totalSamples / channels
        guard frames > 0 else { return [] }

        return data.withUnsafeBytes { raw -> [Int16] in
            var out = [Int16](repeating: 0, count: frames)
            func sample(_ index: Int) -> Float {
                if isFloat {
                    return raw.loadUnaligned(fromByteOffset: index * 4, as: Float32.self) * 32_767
                }
                return Float(raw.loadUnaligned(fromByteOffset: index * 2, as: Int16.self))
            }
            for f in 0..<frames {
                var acc: Float = 0
                for c in 0..<channels {
                    // Non-interleaved: one plane per channel, back to back.
                    acc += sample(nonInterleaved ? c * frames + f : f * channels + c)
                }
                out[f] = PcmResampler.clampToInt16(acc / Float(channels))
            }
            return out
        }
    }
}

/// Gate parameters for a wake-word sensitivity level: score `threshold`
/// (0...1) and consecutive 80 ms frames required (`patience`).
struct WakeWordGateConfig: Equatable {
    let threshold: Float
    let patience: Int
}

/// Maps the JS sensitivity level to its score threshold and patience: higher
/// sensitivity lowers both so quieter/farther speech triggers more easily, at
/// the cost of more false positives in noise. Unknown/nil defaults to "medium".
/// Same values as wakeWordGate in PcmResampler.kt.
func wakeWordGate(_ level: String?) -> WakeWordGateConfig {
    switch level {
    case "low": return WakeWordGateConfig(threshold: 0.8, patience: 4)
    case "high": return WakeWordGateConfig(threshold: 0.5, patience: 2)
    default: return WakeWordGateConfig(threshold: 0.7, patience: 3)
    }
}
