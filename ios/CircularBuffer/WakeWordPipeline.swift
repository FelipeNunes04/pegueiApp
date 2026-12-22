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
/// With a `QuietGate`, the embedding and the classifiers (nearly all the CPU)
/// are skipped while the mic has heard only steady background for longer than
/// the embedding's window: a cached embedding of that background stands in for
/// the skipped ones (refreshed every `QuietGate.refreshChunks`), and the scores
/// are 0. The mel step always runs. Same as WakeWordPipeline.kt.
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
    private let quietGate: QuietGate?
    private var quietFeature: [Float]?
    private var quietSinceRefresh = 0
    /// Chunks whose embedding and classifiers were skipped, and all scored chunks.
    private(set) var skippedChunks = 0
    private(set) var scoredChunks = 0

    init(models: WakeWordModels, quietGate: QuietGate? = QuietGate()) {
        self.models = models
        self.quietGate = quietGate
        maxFeatureFrames = (0..<models.keywordCount).map(models.featureFrames).max() ?? 0
        reset()
    }

    func reset() {
        rawFilled = 0
        // Same seed as Python: a window of ones.
        melFrames = Array(repeating: [Float](repeating: 1, count: Self.melBins), count: Self.melWindow)
        features.removeAll(keepingCapacity: true)
        quietGate?.reset()
        quietFeature = nil
        quietSinceRefresh = 0
    }

    /// `chunk` must be exactly `WakeWordPipeline.chunk` samples at 16 kHz.
    /// Returns one score per keyword, or nil while still warming up.
    func process(_ chunk: [Int16]) throws -> [Float]? {
        precondition(chunk.count == Self.chunk, "chunk must be \(Self.chunk) samples")
        let quiet = quietGate?.update(chunk) ?? false
        raw.removeFirst(Self.chunk)
        raw.append(contentsOf: chunk.map(Float.init))
        rawFilled = min(Self.melInput, rawFilled + Self.chunk)
        guard rawFilled == Self.melInput else { return nil }

        for frame in try models.melspectrogram(raw) {
            melFrames.append(frame.map { $0 / 10 + 2 })
        }
        if melFrames.count > Self.melWindow { melFrames.removeFirst(melFrames.count - Self.melWindow) }

        if quiet, let cached = quietFeature, quietSinceRefresh < QuietGate.refreshChunks,
           maxFeatureFrames > 0, features.count >= maxFeatureFrames {
            quietSinceRefresh += 1
            features.append(cached)
            if features.count > maxFeatureFrames { features.removeFirst(features.count - maxFeatureFrames) }
            skippedChunks += 1
            scoredChunks += 1
            return [Float](repeating: 0, count: models.keywordCount)
        }

        let feature = try models.embedding(melFrames)
        if quiet {
            quietFeature = feature
            quietSinceRefresh = 0
        } else {
            quietFeature = nil
        }
        features.append(feature)
        if features.count > maxFeatureFrames { features.removeFirst(features.count - maxFeatureFrames) }
        guard features.count == maxFeatureFrames, maxFeatureFrames > 0 else { return nil }
        scoredChunks += 1

        return try (0..<models.keywordCount).map { index in
            try models.keywordScore(index, features: Array(features.suffix(models.featureFrames(index))))
        }
    }
}

/// "Nothing but steady background for the last `quietChunks` chunks": RMS of
/// each 80 ms chunk against an adaptive noise floor (falls fast, rises slowly).
/// `quietChunks` covers the embedding's window plus the mel context (~790 ms).
/// Twin of QuietGate in WakeWordPipeline.kt -- keep the constants in step.
final class QuietGate {
    static let minRms = 60.0
    static let ratio = 1.6
    static let quietChunks = 11
    static let refreshChunks = 25
    private static let floorFall = 0.1
    private static let floorRise = 0.002

    private var floor = -1.0
    private var quietRun = 0

    func reset() {
        floor = -1
        quietRun = 0
    }

    /// Feeds one chunk; true when the last `quietChunks` chunks were all quiet.
    func update(_ chunk: [Int16]) -> Bool {
        var sum = 0.0
        for sample in chunk { sum += Double(sample) * Double(sample) }
        let rms = (sum / Double(max(chunk.count, 1))).squareRoot()
        let loud = rms > max(Self.minRms, floor < 0 ? .greatestFiniteMagnitude : floor * Self.ratio)
        if floor < 0 {
            floor = rms
        } else if rms < floor {
            floor += (rms - floor) * Self.floorFall
        } else {
            floor += (rms - floor) * Self.floorRise
        }
        quietRun = loud ? 0 : quietRun + 1
        return quietRun >= Self.quietChunks
    }
}
