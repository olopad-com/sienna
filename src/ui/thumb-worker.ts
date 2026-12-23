/** Makes one small picture out of a large one, away from the window, so that a gallery of thousands scrolls smoothly. */
import { behindOf, SAMPLE } from './files/behind.ts';

interface Job {
  id: number;
  url: string;
  width: number;
}

const HIGHEST = 3;

self.onmessage = async ({ data: { id, url, width } }: MessageEvent<Job>) => {
  try {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error('Not there');
    const blob = await answer.blob();
    const whole = await createImageBitmap(blob);
    const size = { width: whole.width, height: whole.height };
    const scale = width / whole.width;
    let made = blob;
    if (scale < 0.8) {
      // Only the top of a very long page.
      const height = Math.min(whole.height * scale, width * HIGHEST);
      const canvas = new OffscreenCanvas(width, Math.max(1, Math.round(height)));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No canvas');
      context.imageSmoothingQuality = 'high';
      context.drawImage(whole, 0, 0, width, whole.height * scale);
      made = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
    }
    let behind = null;
    if (blob.type !== 'image/jpeg') {
      const context = new OffscreenCanvas(SAMPLE, SAMPLE).getContext('2d', { willReadFrequently: true });
      context?.drawImage(whole, 0, 0, SAMPLE, SAMPLE);
      if (context) behind = behindOf(context.getImageData(0, 0, SAMPLE, SAMPLE).data);
    }
    whole.close();
    self.postMessage({ id, blob: made, facts: { ...size, seconds: null, behind } });
  } catch {
    self.postMessage({ id, blob: null, facts: null });
  }
};
