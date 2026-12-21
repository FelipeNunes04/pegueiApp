import type { ProRecurso } from '../../analytics';
import type { VideoFps, VideoQuality } from '../../shared/types';

/**
 * Free vs Pro, as pure rules. Wave 1 (see docs/monetizacao.md):
 * - Free keeps everything the app did before 1.5.0 except 4K and 60 fps:
 *   buffer up to 60 s, save, share, export, voice command, pocket mode.
 * - Pro adds 4K and 60 fps capture.
 *
 * `hasProCapture` already folds in the remote flags and grandfathering (see
 * useProCapture), so these functions only answer "with this access, what
 * does the camera really record?".
 */

/** Paywall reasons: each one gets its own headline on the paywall. */
export type ProFeature = ProRecurso;

export const FREE_MAX_QUALITY: VideoQuality = '1080p';
export const FREE_MAX_FPS: VideoFps = 30;

export function isQualityPro(quality: VideoQuality): boolean {
  return quality === '4k';
}

export function isFpsPro(fps: VideoFps): boolean {
  return fps === 60;
}

/** The quality the camera records: the chosen one, or 1080p when it needs Pro and the user has no access. */
export function effectiveQuality(chosen: VideoQuality, hasProCapture: boolean): VideoQuality {
  return !hasProCapture && isQualityPro(chosen) ? FREE_MAX_QUALITY : chosen;
}

/** The frame rate the camera records: the chosen one, or 30 fps when it needs Pro and the user has no access. */
export function effectiveFps(chosen: VideoFps, hasProCapture: boolean): VideoFps {
  return !hasProCapture && isFpsPro(chosen) ? FREE_MAX_FPS : chosen;
}
