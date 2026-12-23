import CoreVideo
import XCTest

final class WatermarkStamperTests: XCTestCase {
    private let fullRange = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
    private let videoRange = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange

    private func makeBuffer(width: Int, height: Int, format: OSType, luma: UInt8, chroma: UInt8 = 128) -> CVPixelBuffer {
        var buffer: CVPixelBuffer?
        let attrs = [kCVPixelBufferIOSurfacePropertiesKey as String: [:]] as CFDictionary
        XCTAssertEqual(CVPixelBufferCreate(nil, width, height, format, attrs, &buffer), kCVReturnSuccess)
        let pb = buffer!
        CVPixelBufferLockBaseAddress(pb, [])
        for plane in 0..<2 {
            let base = CVPixelBufferGetBaseAddressOfPlane(pb, plane)!
            let bytes = CVPixelBufferGetBytesPerRowOfPlane(pb, plane) * CVPixelBufferGetHeightOfPlane(pb, plane)
            memset(base, Int32(plane == 0 ? luma : chroma), bytes)
        }
        CVPixelBufferUnlockBaseAddress(pb, [])
        return pb
    }

    private func planes(_ pb: CVPixelBuffer) -> (y: [UInt8], c: [UInt8], yStride: Int, cStride: Int) {
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        func copy(_ plane: Int) -> ([UInt8], Int) {
            let stride = CVPixelBufferGetBytesPerRowOfPlane(pb, plane)
            let count = stride * CVPixelBufferGetHeightOfPlane(pb, plane)
            let base = CVPixelBufferGetBaseAddressOfPlane(pb, plane)!.assumingMemoryBound(to: UInt8.self)
            return (Array(UnsafeBufferPointer(start: base, count: count)), stride)
        }
        let (y, ys) = copy(0)
        let (c, cs) = copy(1)
        return (y, c, ys, cs)
    }

    func testRefusesFormatsAndSizesItCannotHandle() {
        XCTAssertNil(WatermarkStamper(frameWidth: 1920, frameHeight: 1080, pixelFormat: kCVPixelFormatType_32BGRA))
        XCTAssertNil(WatermarkStamper(frameWidth: 1921, frameHeight: 1080, pixelFormat: fullRange))
        XCTAssertNil(WatermarkStamper(frameWidth: 32, frameHeight: 32, pixelFormat: fullRange))
        XCTAssertNotNil(WatermarkStamper(frameWidth: 1920, frameHeight: 1080, pixelFormat: fullRange))
        XCTAssertNotNil(WatermarkStamper(frameWidth: 1920, frameHeight: 1080, pixelFormat: videoRange))
    }

    /// Raw frames are landscape; the clip plays rotated 90° clockwise, so the
    /// upright bottom-right corner is the raw top-right corner.
    func testRectSitsInTheUprightBottomRightCornerForEveryPreset() {
        for (w, h) in [(1280, 720), (1920, 1080), (3840, 2160)] {
            let stamper = WatermarkStamper(frameWidth: w, frameHeight: h, pixelFormat: fullRange)!
            let r = stamper.rawRect
            XCTAssertTrue(r.x % 2 == 0 && r.y % 2 == 0 && r.width % 2 == 0 && r.height % 2 == 0, "\(w)x\(h) \(r)")
            XCTAssertGreaterThanOrEqual(r.x, 0)
            XCTAssertGreaterThanOrEqual(r.y, 0)
            XCTAssertLessThanOrEqual(r.x + r.width, w)
            XCTAssertLessThanOrEqual(r.y + r.height, h)
            // Right edge of raw = bottom of the upright video; top of raw = its right side.
            XCTAssertGreaterThan(r.x, w * 3 / 4, "\(w)x\(h) \(r)")
            XCTAssertLessThan(r.y, h / 8, "\(w)x\(h) \(r)")
            // Subtle: well under a fifth of the upright width, a sliver of its height.
            XCTAssertLessThan(r.height, h / 5)
            XCTAssertLessThan(r.width, w / 10)
        }
    }

    func testStampsOnlyInsideItsRectAndKeepsChromaNeutralOverGrey() {
        let w = 1920, h = 1080
        let stamper = WatermarkStamper(frameWidth: w, frameHeight: h, pixelFormat: fullRange)!
        let pb = makeBuffer(width: w, height: h, format: fullRange, luma: 40)
        let before = planes(pb)
        XCTAssertTrue(stamper.stamp(pb))
        let after = planes(pb)
        let r = stamper.rawRect

        var changedInside = 0
        for y in 0..<h {
            for x in 0..<w {
                let i = y * before.yStride + x
                let inside = x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
                if inside {
                    if after.y[i] != before.y[i] { changedInside += 1 }
                } else if after.y[i] != before.y[i] {
                    XCTFail("luma changed outside the mark at \(x),\(y)")
                    return
                }
            }
        }
        XCTAssertGreaterThan(changedInside, 200, "the mark should be visible")
        // White text brightens the frame, but at ~55% opacity it never turns solid white.
        let brightest = after.y.max()!
        XCTAssertGreaterThan(brightest, 120)
        XCTAssertLessThan(brightest, 200)
        // Neutral chroma stays neutral (the mark is grey).
        XCTAssertEqual(after.c, before.c)
    }

    func testNeverOverflowsOnWhiteAndStaysInVideoRange() {
        let w = 1920, h = 1080
        let full = WatermarkStamper(frameWidth: w, frameHeight: h, pixelFormat: fullRange)!
        let white = makeBuffer(width: w, height: h, format: fullRange, luma: 255)
        XCTAssertTrue(full.stamp(white))
        XCTAssertLessThanOrEqual(planes(white).y.max()!, 255)

        let video = WatermarkStamper(frameWidth: w, frameHeight: h, pixelFormat: videoRange)!
        for luma: UInt8 in [16, 235] {
            let pb = makeBuffer(width: w, height: h, format: videoRange, luma: luma)
            XCTAssertTrue(video.stamp(pb))
            let p = planes(pb)
            let r = video.rawRect
            for y in r.y..<(r.y + r.height) {
                for x in r.x..<(r.x + r.width) {
                    let v = p.y[y * p.yStride + x]
                    XCTAssertTrue((16...235).contains(v), "luma \(v) out of video range at \(x),\(y)")
                }
            }
        }
    }

    func testLeavesMismatchedFramesUntouched() {
        let stamper = WatermarkStamper(frameWidth: 1920, frameHeight: 1080, pixelFormat: fullRange)!
        let other = makeBuffer(width: 1280, height: 720, format: fullRange, luma: 40)
        let before = planes(other)
        XCTAssertFalse(stamper.matches(other))
        XCTAssertFalse(stamper.stamp(other))
        XCTAssertEqual(planes(other).y, before.y)

        let otherFormat = makeBuffer(width: 1920, height: 1080, format: videoRange, luma: 40)
        let beforeFormat = planes(otherFormat)
        XCTAssertFalse(stamper.stamp(otherFormat))
        XCTAssertEqual(planes(otherFormat).y, beforeFormat.y)
    }

    func testColouredChromaIsOnlyPulledTowardNeutralInsideTheMark() {
        let w = 1280, h = 720
        let stamper = WatermarkStamper(frameWidth: w, frameHeight: h, pixelFormat: fullRange)!
        let pb = makeBuffer(width: w, height: h, format: fullRange, luma: 90, chroma: 200)
        let before = planes(pb)
        XCTAssertTrue(stamper.stamp(pb))
        let after = planes(pb)
        let r = stamper.rawRect
        for cy in 0..<(h / 2) {
            for cx in 0..<(w / 2) {
                for k in 0..<2 {
                    let i = cy * before.cStride + cx * 2 + k
                    let inside = cx * 2 >= r.x && cx * 2 < r.x + r.width && cy * 2 >= r.y && cy * 2 < r.y + r.height
                    if inside {
                        XCTAssertTrue((128...200).contains(after.c[i]))
                    } else {
                        XCTAssertEqual(after.c[i], before.c[i])
                    }
                }
            }
        }
    }
}
