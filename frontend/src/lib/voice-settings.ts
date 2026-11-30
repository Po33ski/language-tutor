"use client";

import { createStoredValue } from "@/lib/stored-value";

const voiceSetting = createStoredValue("language-tutor:v1:voice-enabled");

/** Whether the tutor reads its replies aloud. On by default. */
export function useVoiceEnabled(): boolean {
  return voiceSetting.useValue() !== "off";
}

export function setVoiceEnabled(enabled: boolean): void {
  voiceSetting.write(enabled ? "on" : "off");
}

/**
 * Hands-free mode sends an answer after this much silence (ms). Learners often pause to
 * find a word, so the default is longer than in most voice assistants.
 */
export const HANDS_FREE_PAUSES = [1000, 1500, 2500] as const;
export type HandsFreePause = (typeof HANDS_FREE_PAUSES)[number];
const DEFAULT_PAUSE: HandsFreePause = 1500;

const pauseSetting = createStoredValue("language-tutor:v1:hands-free-pause");

export function useHandsFreePause(): HandsFreePause {
  const stored = Number(pauseSetting.useValue());
  return HANDS_FREE_PAUSES.find((pause) => pause === stored) ?? DEFAULT_PAUSE;
}

export function setHandsFreePause(pause: HandsFreePause): void {
  pauseSetting.write(String(pause));
}

const captionsSetting = createStoredValue("language-tutor:v1:live-captions");

/** Live lessons show what the tutor says as text. On by default. */
export function useLiveCaptions(): boolean {
  return captionsSetting.useValue() !== "off";
}

export function setLiveCaptions(on: boolean): void {
  captionsSetting.write(on ? "on" : "off");
}
