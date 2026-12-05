/**
 * The `<audio>` element that plays the tutor's voice: one for the whole app, shared by
 * every lesson page.
 *
 * iOS Safari lets an audio element play on its own only after that element once started
 * playing during a tap; the permission belongs to the element. A lesson the learner comes
 * back to has no tap right before the tutor's next reply (in a live lesson they only
 * talk), so an element created by the lesson page was refused and the tutor stayed
 * silent. This element is unlocked by the tap that opens a lesson, or by any tap inside
 * one, and keeps the permission for as long as the page lives.
 */

let element: HTMLAudioElement | null = null;
// Played during a tap, and not refused since.
let unlocked = false;
let silenceUrl: string | null = null;

export function tutorAudio(): HTMLAudioElement {
  element ??= new Audio();
  return element;
}

/**
 * Lets the tutor's voice play later without a tap. Call it synchronously in a click or key
 * handler: it plays a moment of silence while the browser still counts the tap. Does
 * nothing once unlocked or while a clip plays, so it is cheap to call on every tap.
 */
export function unlockTutorAudio(): void {
  const audio = tutorAudio();
  if (unlocked || !audio.paused) return;
  silenceUrl ??= URL.createObjectURL(silentWav());
  audio.src = silenceUrl;
  audio.play().then(
    () => {
      unlocked = true;
    },
    () => {}, // refused, or a clip of the tutor replaced the silence first
  );
}

/** The browser refused to play: the next tap has to unlock the element again. */
export function markTutorAudioLocked(): void {
  unlocked = false;
}

/** A tenth of a second of silence as a 16-bit mono WAV file. */
function silentWav(): Blob {
  const rate = 24_000;
  const dataBytes = (rate / 10) * 2;
  const header = new DataView(new ArrayBuffer(44));
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) header.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  header.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  header.setUint32(16, 16, true); // size of this chunk
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true); // bytes per second
  header.setUint16(32, 2, true); // bytes per frame
  header.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  header.setUint32(40, dataBytes, true);
  return new Blob([header, new Uint8Array(dataBytes)], { type: "audio/wav" });
}
