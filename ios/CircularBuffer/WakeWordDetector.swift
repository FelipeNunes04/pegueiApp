import AudioToolbox
import Foundation
import TensorFlowLite

/// "Peguei!" wake word on openWakeWord models run by TensorFlow Lite, fed
/// from the capture session's own AVCaptureAudioDataOutput
/// (CameraEncoderController.pcmTap), never a second audio input. Swift twin of
/// android/.../voice/WakeWordDetector.kt.
///
/// iOS suspends capture when the app leaves the foreground, so here the wake
/// word works only with the camera screen up (pocket mode included) -- unlike
/// Android, where it also works with the screen locked.
///
/// Threading: `offer` runs on the capture's audio queue and only converts the
/// chunk to mono Int16 before hopping to `queue`, which owns the models, the
/// resampler and the frame assembler. If the worker falls behind by more than
/// `maxPendingChunks`, chunks are dropped rather than queued without bound.
///
/// Resources (folder reference `Peguei/WakeWord`, bundled as `WakeWord/`):
/// the shared feature models `melspectrogram.tflite` and
/// `embedding_model.tflite` (openWakeWord v0.5.1, Apache-2.0), and every other
/// `*.tflite` there is a keyword classifier (e.g. `peguei.tflite`) -- the same
/// files as Android. Missing any of them = unavailable. No key, no network.
final class WakeWordDetector {
    static let resourceDirectory = "WakeWord"
    static let melModel = "melspectrogram.tflite"
    static let embeddingModel = "embedding_model.tflite"
    static let detectionCooldown: TimeInterval = 1.5
    private static let maxPendingChunks = 64

    struct Availability {
        let available: Bool
        let reason: String
        let keywords: [String]
    }

    var onDetected: ((String) -> Void)?
    var onError: ((String, String?) -> Void)?

    private let queue = DispatchQueue(label: "com.peguei.wakeword", qos: .userInitiated)
    private let directory: String
    private let keywordFiles: [String]
    private let gateConfig: WakeWordGateConfig

    // Owned by `queue`.
    private var models: TFLiteWakeWordModels?
    private var pipeline: WakeWordPipeline?
    private var resampler: PcmResampler?
    private let assembler = FrameAssembler(frameLength: WakeWordPipeline.chunk)
    private var cooldown = DetectionCooldown(cooldown: WakeWordDetector.detectionCooldown)
    private var gate: PatienceGate
    private var failed = false

    private let pendingLock = NSLock()
    private var pendingChunks = 0
    private var released = false

    private init(directory: String, keywordFiles: [String], gateConfig: WakeWordGateConfig) {
        self.directory = directory
        self.keywordFiles = keywordFiles
        self.gateConfig = gateConfig
        self.gate = PatienceGate(patience: gateConfig.patience)
    }

    private static var directoryPath: String? {
        Bundle.main.resourceURL?.appendingPathComponent(resourceDirectory).path
    }

    private static func files(in directory: String?) -> [String] {
        guard let directory else { return [] }
        return (try? FileManager.default.contentsOfDirectory(atPath: directory)) ?? []
    }

    /// Every .tflite except the two shared feature models, sorted.
    static func keywordFiles(_ files: [String]) -> [String] {
        files.filter { $0.hasSuffix(".tflite") && $0 != melModel && $0 != embeddingModel }.sorted()
    }

    /// "peguei.tflite" / "peguei_v2.tflite" -> "Peguei".
    static func keywordLabel(_ file: String) -> String {
        let name = (file as NSString).lastPathComponent
        let stem = String(name.split(separator: "_").first ?? Substring(name)).replacingOccurrences(of: ".tflite", with: "")
        return stem.prefix(1).uppercased() + stem.dropFirst()
    }

    /// Cheap check (no model loading): files present.
    static func availability() -> Availability {
        let all = files(in: directoryPath)
        let keywords = keywordFiles(all)
        let reason: String
        if keywords.isEmpty {
            reason = "no_keyword"
        } else if !all.contains(melModel) || !all.contains(embeddingModel) {
            reason = "no_model"
        } else {
            reason = "ok"
        }
        return Availability(available: reason == "ok", reason: reason, keywords: keywords.map(keywordLabel))
    }

    /// The callbacks go in here, before `start()` is queued: set afterwards, a
    /// fast model-loading failure would find no `onError` and be lost.
    static func create(
        gateConfig: WakeWordGateConfig,
        onDetected: @escaping (String) -> Void,
        onError: @escaping (String, String?) -> Void
    ) -> WakeWordDetector? {
        guard availability().available, let directoryPath else { return nil }
        let detector = WakeWordDetector(directory: directoryPath, keywordFiles: keywordFiles(files(in: directoryPath)), gateConfig: gateConfig)
        detector.onDetected = onDetected
        detector.onError = onError
        detector.queue.async { detector.start() }
        return detector
    }

    /// Capture audio queue: convert, then hop off it. Never blocks.
    func offer(data: Data, format: AudioStreamBasicDescription) {
        pendingLock.lock()
        if released || pendingChunks >= Self.maxPendingChunks {
            pendingLock.unlock()
            return
        }
        pendingChunks += 1
        pendingLock.unlock()

        let samples = PcmConversion.monoInt16(from: data, format: format)
        let rate = Int(format.mSampleRate)
        queue.async { [weak self] in
            guard let self else { return }
            self.pendingLock.lock()
            self.pendingChunks -= 1
            self.pendingLock.unlock()
            guard let samples, rate > 0 else { return }
            self.process(samples, sampleRate: rate)
        }
    }

    func release() {
        pendingLock.lock()
        released = true
        pendingLock.unlock()
        queue.async { [self] in
            pipeline = nil
            models = nil
        }
    }

    private func start() {
        do {
            let models = try TFLiteWakeWordModels(directory: directory, keywordFiles: keywordFiles)
            self.models = models
            // No QuietGate yet: it saves ~0.3% of power and was only tested on
            // synthetic audio; a missed "Peguei!" costs a catch. On after field tests.
            pipeline = WakeWordPipeline(models: models, quietGate: nil)
        } catch {
            failed = true
            NSLog("[WakeWordDetector] models failed to load: \(error)")
            onError?("init_failed", "\(error)")
        }
    }

    private func process(_ samples: [Int16], sampleRate: Int) {
        guard !failed, let pipeline else { return }
        // An audio route change (AirPods, HFP) can change the rate mid-session.
        if resampler?.inputRate != sampleRate {
            resampler = PcmResampler(inputRate: sampleRate, outputRate: WakeWordPipeline.sampleRate)
            assembler.reset()
            pipeline.reset()
            gate.reset()
        }
        guard let resampler else { return }
        assembler.push(resampler.process(samples)) { frame in
            guard !failed else { return }
            do {
                guard let scores = try pipeline.process(frame),
                      let fired = gate.update(scores, threshold: gateConfig.threshold) else { return }
                if cooldown.accept(now: ProcessInfo.processInfo.systemUptime) {
                    onDetected?(Self.keywordLabel(keywordFiles[fired]))
                }
            } catch {
                failed = true
                NSLog("[WakeWordDetector] processing stopped: \(error)")
                onError?("process_failed", "\(error)")
            }
        }
    }
}

/// `WakeWordModels` on TensorFlow Lite interpreters (CPU, one thread).
private final class TFLiteWakeWordModels: WakeWordModels {
    private let mel: Interpreter
    private let embeddingModel: Interpreter
    private let keywords: [Interpreter]
    private let keywordFrames: [Int]

    init(directory: String, keywordFiles: [String]) throws {
        var options = Interpreter.Options()
        options.threadCount = 1
        func open(_ file: String) throws -> Interpreter {
            try Interpreter(modelPath: (directory as NSString).appendingPathComponent(file), options: options)
        }
        mel = try open(WakeWordDetector.melModel)
        // The mel model's input is dynamic; fix it before allocating.
        try mel.resizeInput(at: 0, to: Tensor.Shape([1, WakeWordPipeline.melInput]))
        try mel.allocateTensors()
        embeddingModel = try open(WakeWordDetector.embeddingModel)
        try embeddingModel.allocateTensors()
        keywords = try keywordFiles.map { file in
            let interpreter = try open(file)
            try interpreter.allocateTensors()
            return interpreter
        }
        keywordFrames = try keywords.map { try $0.input(at: 0).shape.dimensions[1] }
    }

    var keywordCount: Int { keywords.count }

    func featureFrames(_ index: Int) -> Int { keywordFrames[index] }

    func melspectrogram(_ samples: [Float]) throws -> [[Float]] {
        let values = try run(mel, input: samples)
        let bins = WakeWordPipeline.melBins
        return stride(from: 0, to: values.count - bins + 1, by: bins).map { Array(values[$0..<($0 + bins)]) }
    }

    func embedding(_ melWindow: [[Float]]) throws -> [Float] {
        try run(embeddingModel, input: melWindow.flatMap { $0 })
    }

    func keywordScore(_ index: Int, features: [[Float]]) throws -> Float {
        try run(keywords[index], input: features.flatMap { $0 }).first ?? 0
    }

    private func run(_ interpreter: Interpreter, input: [Float]) throws -> [Float] {
        try interpreter.copy(input.withUnsafeBufferPointer { Data(buffer: $0) }, toInputAt: 0)
        try interpreter.invoke()
        let data = try interpreter.output(at: 0).data
        return data.withUnsafeBytes { Array($0.bindMemory(to: Float32.self)) }
    }
}
