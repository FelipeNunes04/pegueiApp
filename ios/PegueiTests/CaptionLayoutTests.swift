import CoreGraphics
import XCTest

final class CaptionLayoutTests: XCTestCase {
    // The "Gravado com PegueiApp" mark burned in at recording, as the export reserves it.
    private func recordedMark(_ size: CGSize) -> CaptionLayout.Mark {
        CaptionLayout.Mark(left: size.width * (1 - 0.045 - 0.2), width: size.width * 0.2, top: size.width * 0.14)
    }

    func testPortraitKeepsTheCurrentLayout() {
        let size = CGSize(width: 1080, height: 1920)
        XCTAssertEqual(CaptionLayout.scale(renderSize: size), 1, accuracy: 0.0001)
        // Before: margin * 4 = 0.16 W, also for a wide card next to the recorded mark.
        XCTAssertEqual(CaptionLayout.bottomLift(renderSize: size, captionWidth: 300, marks: [recordedMark(size)]), 1080 * 0.16, accuracy: 0.01)
        XCTAssertEqual(CaptionLayout.bottomLift(renderSize: size, captionWidth: 990, marks: [recordedMark(size)]), 1080 * 0.16, accuracy: 0.01)
    }

    func testLandscapeSizesAndLiftsFromTheShortSide() {
        // Before: scale 1.78 and a lift of 0.16 W = 307 pt, 28% of the height.
        let size = CGSize(width: 1920, height: 1080)
        XCTAssertEqual(CaptionLayout.scale(renderSize: size), 1, accuracy: 0.0001)
        let lift = CaptionLayout.bottomLift(renderSize: size, captionWidth: 300, marks: [recordedMark(size)])
        XCTAssertEqual(lift, 1080 * 0.16, accuracy: 0.01)
    }

    func testAWideCaptionClimbsAboveTheMarkItWouldHit() {
        let size = CGSize(width: 1920, height: 1080)
        let mark = recordedMark(size)
        let lift = CaptionLayout.bottomLift(renderSize: size, captionWidth: 1700, marks: [mark])
        XCTAssertEqual(lift, mark.top + 1080 * 0.02, accuracy: 0.01)
    }

    func testABottomLeftSponsorMarkIsClearedInLandscape() {
        let size = CGSize(width: 1920, height: 1080)
        let mark = CaptionLayout.Mark(left: 1920 * 0.04, width: 1920 * 0.22, top: 1920 * 0.04 + 1920 * 0.106)
        XCTAssertGreaterThanOrEqual(CaptionLayout.bottomLift(renderSize: size, captionWidth: 300, marks: [mark]), mark.top)
    }
}
