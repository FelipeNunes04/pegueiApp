import CoreGraphics

/// Where the species/weight caption card sits in an exported video. Sizes and the
/// lift come from the frame's short side, so a landscape export gets the same card,
/// at the same height from the bottom, as a portrait one. Mirrors CaptionLayout.kt.
enum CaptionLayout {
    /// A mark in the bottom band: its left edge and width, and its top edge in points up from the bottom.
    struct Mark {
        let left: CGFloat
        let width: CGFloat
        let top: CGFloat
    }

    /// Scale of the caption card relative to a 1080-wide portrait video.
    static func scale(renderSize: CGSize) -> CGFloat {
        min(renderSize.width, renderSize.height) / 1080
    }

    static func left(renderSize: CGSize) -> CGFloat {
        renderSize.width * 0.04
    }

    /// How far up from the bottom edge the card's bottom goes: 0.16 of the short
    /// side, or higher when the card would run into a mark in the bottom band.
    static func bottomLift(renderSize: CGSize, captionWidth: CGFloat, marks: [Mark]) -> CGFloat {
        let short = min(renderSize.width, renderSize.height)
        let gap = short * 0.02
        let left = left(renderSize: renderSize)
        var lift = short * 0.16
        for mark in marks where left < mark.left + mark.width + gap && left + captionWidth + gap > mark.left {
            lift = max(lift, mark.top + gap)
        }
        return lift
    }
}
