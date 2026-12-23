import AVFoundation
import CoreVideo
import UIKit
import VideoToolbox
import XCTest

/// Long-recording check for the burned-in mark, meant for a real iPhone.
///
/// Feeds many minutes of camera-like frames (IOSurface 420f buffers from a
/// pool, like AVCaptureVideoDataOutput hands out) through the same steps as
/// CameraEncoderController.captureOutput: stamp in place, then the hardware
/// H.264 encoder with the app's settings, then an MP4. Then it checks that
/// - every frame was stamped and encoded, none lost, none out of order;
/// - stamping stayed far under the frame budget for the whole run;
/// - memory did not grow over the run;
/// - the mark is in the saved video at the start, middle and end, and only
///   in its corner.
///
/// Skipped unless PEGUEI_LONG_RUN is set, so normal unit runs stay fast. Run:
///   TEST_RUNNER_PEGUEI_LONG_RUN=1 [TEST_RUNNER_PEGUEI_LONG_RUN_MINUTES=10] \
///   xcodebuild test ... -destination 'id=<iPhone>' \
///     -only-testing:PegueiTests/WatermarkLongRunTests
final class WatermarkLongRunTests: XCTestCase {
    private struct Preset {
        let width: Int
        let height: Int
        let fps: Int
    }

    private var minutes: Double {
        Double(ProcessInfo.processInfo.environment["PEGUEI_LONG_RUN_MINUTES"] ?? "") ?? 10
    }

    override func setUpWithError() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["PEGUEI_LONG_RUN"] != nil,
                          "Long run: set TEST_RUNNER_PEGUEI_LONG_RUN=1 to run it (on a device).")
        continueAfterFailure = true
        // iOS refuses the hardware encoder to an app that isn't in the
        // foreground (FigApplicationStateMonitor -19431), exactly like the
        // real app in the background. Keep the screen on for the whole run
        // and start only with the host app in front.
        let active: Bool = MainActor.assumeIsolated {
            UIApplication.shared.isIdleTimerDisabled = true
            return UIApplication.shared.applicationState == .active
        }
        try XCTSkipUnless(active, "Unlock the iPhone and keep the test app on screen.")
    }

    override func tearDown() {
        MainActor.assumeIsolated { UIApplication.shared.isIdleTimerDisabled = false }
        super.tearDown()
    }

    func test4K60() throws { try run(Preset(width: 3840, height: 2160, fps: 60)) }
    func test1080p60() throws { try run(Preset(width: 1920, height: 1080, fps: 60)) }
    func test720p30() throws { try run(Preset(width: 1280, height: 720, fps: 30)) }

    // MARK: - The run

    private func run(_ preset: Preset) throws {
        let label = "\(preset.width)x\(preset.height)@\(preset.fps)"
        let frameCount = Int(minutes * 60 * Double(preset.fps))
        let format = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
        let stamper = try XCTUnwrap(WatermarkStamper(frameWidth: preset.width, frameHeight: preset.height, pixelFormat: format))
        let rect = stamper.rawRect

        let pool = try makePool(preset, format: format)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("peguei-longrun-\(label).mp4")
        try? FileManager.default.removeItem(at: url)
        defer { try? FileManager.default.removeItem(at: url) }

        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        var writerInput: AVAssetWriterInput?
        let writeLock = NSLock()
        var written = 0
        var lastPts = CMTime.negativeInfinity
        var outOfOrder = 0
        var encodeErrors = 0
        var firstError: String?
        func noteError(_ text: String) {
            encodeErrors += 1
            if firstError == nil { firstError = text }
        }
        let inFlight = DispatchSemaphore(value: 8)

        var sessionOut: VTCompressionSession?
        XCTAssertEqual(VTCompressionSessionCreate(
            allocator: kCFAllocatorDefault, width: Int32(preset.width), height: Int32(preset.height),
            codecType: kCMVideoCodecType_H264, encoderSpecification: nil, imageBufferAttributes: nil,
            compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &sessionOut
        ), noErr)
        let session = try XCTUnwrap(sessionOut)
        // The app's settings (CameraEncoderController.makeCompressionSession),
        // except RealTime off and a lower bit rate so the run goes faster than
        // real time and the file stays small.
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanFalse)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_ProfileLevel, value: kVTProfileLevel_H264_Main_AutoLevel)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration, value: 1.0 as CFNumber)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_ExpectedFrameRate, value: preset.fps as CFNumber)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AverageBitRate, value: 8_000_000 as CFNumber)
        VTCompressionSessionPrepareToEncodeFrames(session)

        let memoryStart = footprintMB()
        var memoryPeak = memoryStart
        var memoryWarm = memoryStart
        var stampTimes = [Double]()
        stampTimes.reserveCapacity(frameCount)
        var stampFailures = 0
        let started = Date()

        for i in 0..<frameCount {
            try autoreleasepool {
                var pbOut: CVPixelBuffer?
                XCTAssertEqual(CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pbOut), kCVReturnSuccess)
                let pb = try XCTUnwrap(pbOut)
                fill(pb, frame: i, preset: preset, avoiding: rect)

                // What captureOutput does.
                let t0 = DispatchTime.now().uptimeNanoseconds
                if stamper.matches(pb) {
                    if !stamper.stamp(pb) { stampFailures += 1 }
                } else {
                    stampFailures += 1
                }
                stampTimes.append(Double(DispatchTime.now().uptimeNanoseconds - t0) / 1_000_000)

                let pts = CMTime(value: CMTimeValue(i), timescale: CMTimeScale(preset.fps))
                inFlight.wait()
                let status = VTCompressionSessionEncodeFrame(
                    session, imageBuffer: pb, presentationTimeStamp: pts, duration: .invalid,
                    frameProperties: nil, infoFlagsOut: nil
                ) { status, _, sample in
                    defer { inFlight.signal() }
                    writeLock.lock()
                    defer { writeLock.unlock() }
                    guard status == noErr, let sample else {
                        noteError("encoder status \(status) at frame \(written + encodeErrors)")
                        return
                    }
                    if writerInput == nil {
                        let input = AVAssetWriterInput(mediaType: .video, outputSettings: nil,
                                                       sourceFormatHint: CMSampleBufferGetFormatDescription(sample))
                        input.expectsMediaDataInRealTime = false
                        input.transform = CGAffineTransform(rotationAngle: .pi / 2)
                        writer.add(input)
                        writer.startWriting()
                        writer.startSession(atSourceTime: CMSampleBufferGetPresentationTimeStamp(sample))
                        writerInput = input
                    }
                    let samplePts = CMSampleBufferGetPresentationTimeStamp(sample)
                    if CMTimeCompare(samplePts, lastPts) <= 0 { outOfOrder += 1 }
                    lastPts = samplePts
                    while !(writerInput!.isReadyForMoreMediaData) { usleep(500) }
                    if writerInput!.append(sample) {
                        written += 1
                    } else {
                        noteError("append failed at frame \(written + encodeErrors): writer \(writer.status.rawValue) \(String(describing: writer.error))")
                    }
                }
                if status != noErr {
                    inFlight.signal()
                    writeLock.lock(); noteError("encode call \(status) at frame \(i)"); writeLock.unlock()
                }
            }
            if i % 600 == 0 { memoryPeak = max(memoryPeak, footprintMB()) }
            // Baseline once the frame pool, the encoder and the writer have
            // filled up (12 pool frames alone are ~150 MB at 4K).
            if i == min(600, frameCount - 1) { memoryWarm = footprintMB() }
        }
        VTCompressionSessionCompleteFrames(session, untilPresentationTimeStamp: .invalid)
        VTCompressionSessionInvalidate(session)
        let memoryEnd = footprintMB()
        memoryPeak = max(memoryPeak, memoryEnd)

        // A writer that never got a frame can't be finished (it throws).
        guard writer.status == .writing, let writerInput else {
            XCTFail("\(label): nothing was encoded, first error: \(firstError ?? "-")")
            return
        }
        let finished = expectation(description: "writer")
        writerInput.markAsFinished()
        writer.finishWriting { finished.fulfill() }
        wait(for: [finished], timeout: 120)
        XCTAssertEqual(writer.status, .completed, "\(label): \(String(describing: writer.error))")

        // Frames: all stamped, all encoded and written, in order.
        XCTAssertEqual(stampFailures, 0, "\(label): frames left without the mark")
        XCTAssertEqual(encodeErrors, 0, "\(label): encode/write errors, first: \(firstError ?? "-")")
        XCTAssertEqual(outOfOrder, 0, "\(label): frames out of order")
        XCTAssertEqual(written, frameCount, "\(label): frames lost")

        // Stamping cost over the whole run vs a frame's time budget.
        let sorted = stampTimes.sorted()
        let p50 = sorted[sorted.count / 2]
        let p99 = sorted[Int(Double(sorted.count - 1) * 0.99)]
        let worst = sorted.last ?? 0
        let budget = 1000 / Double(preset.fps)
        XCTAssertLessThan(p99, budget * 0.05, "\(label): stamping p99 \(p99) ms over 5% of the frame budget")
        XCTAssertLessThan(worst, budget * 0.5, "\(label): slowest stamp \(worst) ms")

        // No leak: flat from the warm-up point to the end of the run.
        XCTAssertLessThan(memoryEnd - memoryWarm, 20, "\(label): memory grew \(memoryEnd - memoryWarm) MB after warm-up")

        // The saved file: duration, frame count, and the mark in it.
        let asset = AVURLAsset(url: url)
        let track = try XCTUnwrap(asset.tracks(withMediaType: .video).first)
        let duration = CMTimeGetSeconds(asset.duration)
        XCTAssertEqual(duration, Double(frameCount) / Double(preset.fps), accuracy: 0.1, "\(label): duration")
        XCTAssertEqual(try countSamples(asset: asset, track: track), frameCount, "\(label): frames in the file")

        var checks = [String]()
        for fraction in [0.0, 0.25, 0.5, 0.75, 1.0] {
            let seconds = min(max(duration * fraction, 0.5), duration - 0.5)
            let (inside, outside) = try markContrast(asset: asset, at: seconds, rect: rect, preset: preset)
            XCTAssertGreaterThan(inside, 110, "\(label) at \(seconds)s: mark missing (brightest \(inside))")
            XCTAssertLessThan(outside, 70, "\(label) at \(seconds)s: mark outside its corner (brightest \(outside))")
            checks.append(String(format: "%.0fs %d/%d", seconds, inside, outside))
        }

        let elapsed = Date().timeIntervalSince(started)
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
        print(String(format: "LONGRUN %@ frames=%d video=%.1fmin took=%.0fs stamp p50=%.3fms p99=%.3fms max=%.3fms budget=%.1fms mem start=%.0fMB warm=%.0fMB peak=%.0fMB end=%.0fMB file=%.0fMB mark[inside/outside]=%@",
                     label, frameCount, duration / 60, elapsed, p50, p99, worst, budget,
                     memoryStart, memoryWarm, memoryPeak, memoryEnd, Double(size) / 1_048_576, checks.joined(separator: ", ")))
    }

    // MARK: - Frames

    private func makePool(_ preset: Preset, format: OSType) throws -> CVPixelBufferPool {
        let attrs: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: format,
            kCVPixelBufferWidthKey as String: preset.width,
            kCVPixelBufferHeightKey as String: preset.height,
            kCVPixelBufferIOSurfacePropertiesKey as String: [:],
        ]
        var pool: CVPixelBufferPool?
        XCTAssertEqual(CVPixelBufferPoolCreate(nil, [kCVPixelBufferPoolMinimumBufferCountKey as String: 12] as CFDictionary,
                                               attrs as CFDictionary, &pool), kCVReturnSuccess)
        return try XCTUnwrap(pool)
    }

    /// A dark scene with a bright square crossing the middle, so the encoder
    /// has motion to work on and the mark's corner stays dark.
    private func fill(_ pb: CVPixelBuffer, frame: Int, preset: Preset, avoiding rect: (x: Int, y: Int, width: Int, height: Int)) {
        CVPixelBufferLockBaseAddress(pb, [])
        defer { CVPixelBufferUnlockBaseAddress(pb, []) }
        let yBase = CVPixelBufferGetBaseAddressOfPlane(pb, 0)!.assumingMemoryBound(to: UInt8.self)
        let yStride = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
        let cBase = CVPixelBufferGetBaseAddressOfPlane(pb, 1)!
        memset(yBase, 40, yStride * preset.height)
        memset(cBase, 128, CVPixelBufferGetBytesPerRowOfPlane(pb, 1) * preset.height / 2)
        let side = preset.height / 6
        let x = (frame * 8) % max(1, preset.width / 2 - side) + preset.width / 4
        let y = preset.height / 2 - side / 2
        for row in y..<(y + side) {
            memset(yBase + row * yStride + x, 220, side)
        }
    }

    // MARK: - Checking the file

    private func countSamples(asset: AVAsset, track: AVAssetTrack) throws -> Int {
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
        output.alwaysCopiesSampleData = false
        reader.add(output)
        XCTAssertTrue(reader.startReading())
        var count = 0
        while let sample = output.copyNextSampleBuffer() {
            if CMSampleBufferGetNumSamples(sample) > 0 { count += CMSampleBufferGetNumSamples(sample) }
        }
        XCTAssertEqual(reader.status, .completed)
        return count
    }

    /// Brightest luma inside the mark's rect, and in the same-size rect at the
    /// opposite raw corner (upright bottom-left), in a decoded raw frame.
    private func markContrast(asset: AVAsset, at seconds: Double, rect: (x: Int, y: Int, width: Int, height: Int), preset: Preset) throws -> (Int, Int) {
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = false
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let image = try generator.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil)
        XCTAssertEqual(image.width, preset.width)
        XCTAssertEqual(image.height, preset.height)

        let w = image.width, h = image.height
        var grey = [UInt8](repeating: 0, count: w * h)
        let drawn: Bool = grey.withUnsafeMutableBytes { raw in
            guard let ctx = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
            else { return false }
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        XCTAssertTrue(drawn)
        func brightest(x: Int, y: Int) -> Int {
            var best = 0
            for row in y..<(y + rect.height) {
                for col in x..<(x + rect.width) { best = max(best, Int(grey[row * w + col])) }
            }
            return best
        }
        let inside = brightest(x: rect.x, y: rect.y)
        let outside = brightest(x: rect.x, y: h - rect.y - rect.height)
        return (inside, outside)
    }

    private func footprintMB() -> Double {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? Double(info.phys_footprint) / 1_048_576 : 0
    }
}
