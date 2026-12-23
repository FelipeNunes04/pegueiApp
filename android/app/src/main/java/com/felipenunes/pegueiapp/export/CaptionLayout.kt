package com.felipenunes.pegueiapp.export

import kotlin.math.max
import kotlin.math.min

/**
 * Where the species/weight caption card sits in an exported video. Pure maths,
 * kept apart from Media3 so it can be unit-tested.
 *
 * Sizes and the lift come from the frame's short side, so a landscape export
 * gets the same card, at the same height from the bottom, as a portrait one
 * (sizing from the width made it huge and pushed it to mid-frame).
 */
internal object CaptionLayout {
    /** A mark in the bottom band: its left edge and width, and its top edge in px up from the bottom. */
    data class Mark(val left: Float, val width: Float, val top: Float)

    /** Scale of the caption card relative to a 1080-px-wide portrait video. */
    fun scale(frameWidth: Int, frameHeight: Int): Float = min(frameWidth, frameHeight) / 1080f

    /** Left edge of the card, in px. */
    fun left(frameWidth: Int): Float = frameWidth * 0.04f

    /**
     * How far up from the bottom edge the card's bottom goes, in px: 0.16 of the
     * short side, or higher when the card would run into a mark in the bottom band.
     */
    fun bottomLift(frameWidth: Int, frameHeight: Int, captionWidth: Float, marks: List<Mark>): Float {
        val short = min(frameWidth, frameHeight).toFloat()
        val gap = short * 0.02f
        val left = left(frameWidth)
        var lift = short * 0.16f
        for (mark in marks) {
            val overlaps = left < mark.left + mark.width + gap && left + captionWidth + gap > mark.left
            if (overlaps) lift = max(lift, mark.top + gap)
        }
        return lift
    }
}
