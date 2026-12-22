import AudioToolbox
import XCTest


final class PcmResamplerTests: XCTestCase {
    private func tone(_ frequency: Double, rate: Int, seconds: Double, amplitude: Double = 10_000) -> [Int16] {
        (0..<Int(Double(rate) * seconds)).map { n in Int16(amplitude * sin(2 * Double.pi * frequency * Double(n) / Double(rate))) }
    }

    private func rms(_ samples: [Int16], skip: Int = 100) -> Double {
        let body = samples.dropFirst(skip)
        return sqrt(body.reduce(0.0) { $0 + Double($1) * Double($1) } / Double(body.count))
    }

    func testOutputLengthFollowsTheRateRatio() {
        let out = PcmResampler(inputRate: 44_100, outputRate: 16_000).process([Int16](repeating: 0, count: 44_100))
        XCTAssert((15_990...16_000).contains(out.count), "got \(out.count)")
    }

    func testSpeechBandToneKeepsItsLevel() {
        let out = PcmResampler(inputRate: 44_100, outputRate: 16_000).process(tone(1_000, rate: 44_100, seconds: 1))
        XCTAssertEqual(rms(out), 10_000 / sqrt(2), accuracy: 300)
    }

    func testContentAboveOutputNyquistIsFilteredNotAliased() {
        let out = PcmResampler(inputRate: 44_100, outputRate: 16_000).process(tone(12_000, rate: 44_100, seconds: 1))
        XCTAssertLessThan(rms(out), 0.05 * 10_000 / sqrt(2))
    }

    func testChunkedProcessingMatchesOneShot() {
        let input = tone(700, rate: 48_000, seconds: 0.5)
        let whole = PcmResampler(inputRate: 48_000, outputRate: 16_000).process(input)
        let chunked = PcmResampler(inputRate: 48_000, outputRate: 16_000)
        var pieces: [Int16] = []
        var offset = 0
        let sizes = [1, 7, 2048, 333, 4096]
        var i = 0
        while offset < input.count {
            let n = min(sizes[i % sizes.count], input.count - offset)
            i += 1
            pieces += chunked.process(Array(input[offset..<(offset + n)]))
            offset += n
        }
        XCTAssertEqual(whole, pieces)
    }

    func testFrameAssemblerCarriesTheRemainder() {
        let assembler = FrameAssembler(frameLength: 512)
        var frames: [[Int16]] = []
        assembler.push((0..<300).map { Int16($0) }) { frames.append($0) }
        XCTAssertTrue(frames.isEmpty)
        assembler.push((300..<1100).map { Int16($0) }) { frames.append($0) }
        XCTAssertEqual(frames.count, 2)
        XCTAssertEqual(frames[1].first, 512)
        XCTAssertEqual(frames[1].last, 1023)
    }

    func testCooldownDropsASecondDetection() {
        var cooldown = DetectionCooldown(cooldown: 1.5)
        XCTAssertTrue(cooldown.accept(now: 10))
        XCTAssertFalse(cooldown.accept(now: 10.03))
        XCTAssertTrue(cooldown.accept(now: 11.5))
    }

    func testStereoFloatIsDownmixedToMonoInt16() {
        var asbd = AudioStreamBasicDescription()
        asbd.mFormatID = kAudioFormatLinearPCM
        asbd.mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked
        asbd.mChannelsPerFrame = 2
        asbd.mBitsPerChannel = 32
        asbd.mSampleRate = 48_000
        let samples: [Float32] = [0.5, 0.5, -1, 0, 0.25, 0.75]
        let data = samples.withUnsafeBufferPointer { Data(buffer: $0) }
        XCTAssertEqual(PcmConversion.monoInt16(from: data, format: asbd), [16_384, -16_384, 16_384])
    }

    func testInterleavedInt16MonoPassesThrough() {
        var asbd = AudioStreamBasicDescription()
        asbd.mFormatID = kAudioFormatLinearPCM
        asbd.mFormatFlags = kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked
        asbd.mChannelsPerFrame = 1
        asbd.mBitsPerChannel = 16
        let samples: [Int16] = [1, -2, 300, Int16.min]
        let data = samples.withUnsafeBufferPointer { Data(buffer: $0) }
        XCTAssertEqual(PcmConversion.monoInt16(from: data, format: asbd), samples)
    }

    func testCompressedAudioIsRejected() {
        var asbd = AudioStreamBasicDescription()
        asbd.mFormatID = kAudioFormatMPEG4AAC
        XCTAssertNil(PcmConversion.monoInt16(from: Data(count: 8), format: asbd))
    }

    func testPatienceGateNeedsConsecutiveFramesAndRearms() {
        var gate = PatienceGate(patience: 2)
        XCTAssertNil(gate.update([0.9], threshold: 0.5))
        XCTAssertNil(gate.update([0.2], threshold: 0.5))
        XCTAssertNil(gate.update([0.6], threshold: 0.5))
        XCTAssertEqual(gate.update([0.7], threshold: 0.5), 0)
        XCTAssertNil(gate.update([0.8], threshold: 0.5))
        XCTAssertEqual(gate.update([0.8], threshold: 0.5), 0)
    }

    func testPatienceGatePicksTheStrongerKeyword() {
        var gate = PatienceGate(patience: 1)
        XCTAssertEqual(gate.update([0.6, 0.9], threshold: 0.5), 1)
        gate.reset()
        XCTAssertNil(gate.update([0.1, 0.2], threshold: 0.5))
    }

    func testSensitivityLevels() {
        XCTAssertEqual(wakeWordGate("low"), WakeWordGateConfig(threshold: 0.8, patience: 4))
        XCTAssertEqual(wakeWordGate("medium"), WakeWordGateConfig(threshold: 0.7, patience: 3))
        XCTAssertEqual(wakeWordGate("high"), WakeWordGateConfig(threshold: 0.5, patience: 2))
        XCTAssertEqual(wakeWordGate(nil), WakeWordGateConfig(threshold: 0.7, patience: 3))
        XCTAssertEqual(wakeWordGate("unknown"), WakeWordGateConfig(threshold: 0.7, patience: 3))
    }

    func testPatienceGateHonorsEachSensitivityLevel() {
        for level in ["low", "medium", "high"] {
            let config = wakeWordGate(level)
            var gate = PatienceGate(patience: config.patience)
            for _ in 0..<config.patience {
                XCTAssertNil(gate.update([config.threshold - 0.01], threshold: config.threshold))
            }
            for _ in 0..<(config.patience - 1) {
                XCTAssertNil(gate.update([config.threshold], threshold: config.threshold))
            }
            XCTAssertEqual(gate.update([config.threshold], threshold: config.threshold), 0)
        }
    }
}

/// Same cases as WakeWordPipelineTest.kt.
final class WakeWordPipelineTests: XCTestCase {
    /// mel: 8 frames of the input mean; embedding: 96 copies of the last mel
    /// frame's first value; score: first value of the newest feature vector.
    private final class FakeModels: WakeWordModels {
        let frames: [Int]
        var melInputs: [[Float]] = []
        var embeddingInputs: [[[Float]]] = []
        var scoreInputs: [[[Float]]] = []

        init(frames: [Int] = [16]) { self.frames = frames }

        func melspectrogram(_ samples: [Float]) throws -> [[Float]] {
            melInputs.append(samples)
            let mean = samples.reduce(0, +) / Float(samples.count)
            return Array(repeating: Array(repeating: mean, count: WakeWordPipeline.melBins), count: 8)
        }

        func embedding(_ melWindow: [[Float]]) throws -> [Float] {
            embeddingInputs.append(melWindow)
            return Array(repeating: melWindow.last![0], count: WakeWordPipeline.embeddingSize)
        }

        var keywordCount: Int { frames.count }
        func featureFrames(_ index: Int) -> Int { frames[index] }

        func keywordScore(_ index: Int, features: [[Float]]) throws -> Float {
            scoreInputs.append(features)
            return features.last![0]
        }
    }

    private func chunk(_ value: Int16) -> [Int16] { Array(repeating: value, count: WakeWordPipeline.chunk) }

    func testNoScoreUntilContextAndFullFeatureWindow() throws {
        let pipeline = WakeWordPipeline(models: FakeModels(), quietGate: nil)
        for i in 1...16 { XCTAssertNil(try pipeline.process(chunk(0)), "chunk \(i)") }
        XCTAssertNotNil(try pipeline.process(chunk(0)))
    }

    func testMelInputIsContextPlusChunkUnscaled() throws {
        let models = FakeModels()
        let pipeline = WakeWordPipeline(models: models, quietGate: nil)
        _ = try pipeline.process(chunk(100))
        _ = try pipeline.process(chunk(-200))
        let input = try XCTUnwrap(models.melInputs.first)
        XCTAssertEqual(models.melInputs.count, 1)
        XCTAssertEqual(input.count, WakeWordPipeline.melInput)
        XCTAssertEqual(input[0], 100)
        XCTAssertEqual(input[WakeWordPipeline.melContext - 1], 100)
        XCTAssertEqual(input[WakeWordPipeline.melContext], -200)
        XCTAssertEqual(input.last, -200)
    }

    func testMelFramesAreTransformedAndWindowed() throws {
        let models = FakeModels()
        let pipeline = WakeWordPipeline(models: models, quietGate: nil)
        _ = try pipeline.process(chunk(30))
        _ = try pipeline.process(chunk(30))
        let window = try XCTUnwrap(models.embeddingInputs.first)
        XCTAssertEqual(window.count, WakeWordPipeline.melWindow)
        XCTAssertEqual(window.first?[0], 1)
        XCTAssertEqual(window.last?[0], 5)
        XCTAssertEqual(window.filter { $0[0] == 1 }.count, 68)
    }

    func testClassifierSeesNewestFeaturesInOrder() throws {
        let models = FakeModels()
        let pipeline = WakeWordPipeline(models: models, quietGate: nil)
        for _ in 1...17 { _ = try pipeline.process(chunk(0)) }
        let scores = try XCTUnwrap(try pipeline.process(chunk(50)))
        let expected = (50 * Float(WakeWordPipeline.chunk) / Float(WakeWordPipeline.melInput)) / 10 + 2
        XCTAssertEqual(scores[0], expected, accuracy: 1e-4)
        let features = try XCTUnwrap(models.scoreInputs.last)
        XCTAssertEqual(features.count, 16)
        XCTAssertEqual(features[14][0], 2, accuracy: 1e-4)
        XCTAssertEqual(features[15][0], expected, accuracy: 1e-4)
    }

    func testEachKeywordGetsItsOwnWindow() throws {
        let models = FakeModels(frames: [16, 4])
        let pipeline = WakeWordPipeline(models: models, quietGate: nil)
        for _ in 1...16 { XCTAssertNil(try pipeline.process(chunk(0))) }
        XCTAssertEqual(try pipeline.process(chunk(0))?.count, 2)
        XCTAssertEqual(models.scoreInputs.map(\.count), [16, 4])
    }

    func testResetStartsWarmUpOver() throws {
        let pipeline = WakeWordPipeline(models: FakeModels(), quietGate: nil)
        for _ in 1...17 { _ = try pipeline.process(chunk(0)) }
        pipeline.reset()
        for _ in 1...16 { XCTAssertNil(try pipeline.process(chunk(0))) }
        XCTAssertNotNil(try pipeline.process(chunk(0)))
    }

    // MARK: QuietGate (twin of WakeWordPipelineTest.kt)

    private func quietTone(_ amplitude: Double) -> [Int16] {
        (0..<WakeWordPipeline.chunk).map { Int16(amplitude * sin(2 * Double.pi * 440 * Double($0) / Double(WakeWordPipeline.sampleRate))) }
    }

    func testGateOpensOnlyAfterAFullWindowOfQuiet() {
        let gate = QuietGate()
        for i in 1..<QuietGate.quietChunks { XCTAssertFalse(gate.update(quietTone(0)), "chunk \(i)") }
        XCTAssertTrue(gate.update(quietTone(0)))
        XCTAssertFalse(gate.update(quietTone(8000)))
    }

    func testEngineNoiseBecomesTheFloorAndAVoiceOverItStillCounts() {
        let gate = QuietGate()
        for _ in 0..<200 { _ = gate.update(quietTone(2000)) }
        XCTAssertTrue(gate.update(quietTone(2000)))
        XCTAssertFalse(gate.update(quietTone(3600)))
    }

    func testQuietChunksSkipEmbeddingAndScoreZero() throws {
        let models = FakeModels()
        let pipeline = WakeWordPipeline(models: models)
        for _ in 0..<40 { _ = try pipeline.process(quietTone(0)) }
        let embeddingsBefore = models.embeddingInputs.count
        let skippedBefore = pipeline.skippedChunks
        let results = try (1...10).map { _ in try pipeline.process(quietTone(0)) }
        let refreshed = models.embeddingInputs.count - embeddingsBefore
        XCTAssertLessThanOrEqual(refreshed, 1)
        XCTAssertEqual(pipeline.skippedChunks, skippedBefore + 10 - refreshed)
        XCTAssertEqual(results.filter { $0 == [0] }.count, 10 - refreshed)
        let afterQuiet = models.embeddingInputs.count
        _ = try pipeline.process(quietTone(8000))
        XCTAssertEqual(models.embeddingInputs.count, afterQuiet + 1)
    }
}

