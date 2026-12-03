import Foundation

/// The three openWakeWord models, behind a protocol so `WakeWordPipeline`
/// stays runtime-free (unit-tested with fakes; TensorFlow Lite in
/// WakeWordDetector.swift). Swift twin of android/.../voice/WakeWordPipeline.kt.
protocol WakeWordModels: AnyObject {
    /// `WakeWordPipeline.melInput` samples (PCM16 values as floats, not
    /// scaled) -> mel frames of `melBins`, untransformed.
    func melspectrogram(_ samples: [Float]) throws -> [[Float]]
    /// `WakeWordPipeline.melWindow` mel frames -> one `embeddingSize` vector.
    func embedding(_ melWindow: [[Float]]) throws -> [Float]
    var keywordCount: Int { get }
    /// How many feature vectors keyword `index`'s classifier takes (16 for stock training).
    func featureFrames(_ index: Int) -> Int
    /// Last `featureFrames` feature vectors -> score 0...1.
    func keywordScore(_ index: Int, features: [[Float]]) throws -> Float
}

/// openWakeWord's streaming feature pipeline for exactly one 80 ms chunk per
/// call: melspectrogram (chunk + 480 samples of context, `x / 10 + 2`), then
/// speech_embedding over the last 76 mel frames, then each keyword classifier
/// over the last N embeddings. See WakeWordPipeline.kt for how it differs
/// from the Python package (start-up only) and how it was checked.
///
/// Not thread-safe: the detector's queue owns it.
final class WakeWordPipeline {
    static let chunk = 1280
    static let sampleRate = 16_000
    static let melContext = 480
    static let melInput = chunk + melContext
    static let melWindow = 76
    static let melBins = 32
    static let embeddingSize = 96

    private let models: WakeWordModels
    private let maxFeatureFrames: Int
    private var raw = [Float](repeating: 0, count: WakeWordPipeline.melInput)
    private var rawFilled = 0
    private var melFrames: [[Float]] = []
    private var features: [[Float]] = []

    init(models: WakeWordModels) {
        self.models = models
        maxFeatureFrames = (0..<models.keywordCount).map(models.featureFrames).max() ?? 0
        reset()
    }

    func reset() {
        rawFilled = 0
        // Same seed as Python: a window of ones.
        melFrames = Array(repeating: [Float](repeating: 1, count: Self.melBins), count: Self.melWindow)
        features.removeAll(keepingCapacity: true)
    }

    /// `chunk` must be exactly `WakeWordPipeline.chunk` samples at 16 kHz.
    /// Returns one score per keyword, or nil while still warming up.
    func process(_ chunk: [Int16]) throws -> [Float]? {
        precondition(chunk.count == Self.chunk, "chunk must be \(Self.chunk) samples")
        raw.removeFirst(Self.chunk)
        raw.append(contentsOf: chunk.map(Float.init))
        rawFilled = min(Self.melInput, rawFilled + Self.chunk)
        guard rawFilled == Self.melInput else { return nil }

        for frame in try models.melspectrogram(raw) {
            melFrames.append(frame.map { $0 / 10 + 2 })
        }
        if melFrames.count > Self.melWindow { melFrames.removeFirst(melFrames.count - Self.melWindow) }

        features.append(try models.embedding(melFrames))
        if features.count > maxFeatureFrames { features.removeFirst(features.count - maxFeatureFrames) }
        guard features.count == maxFeatureFrames, maxFeatureFrames > 0 else { return nil }

        return try (0..<models.keywordCount).map { index in
            try models.keywordScore(index, features: Array(features.suffix(models.featureFrames(index))))
        }
    }
}
