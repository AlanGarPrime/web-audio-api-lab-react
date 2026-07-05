/** Split from support.ts to keep constraints.ts dependency-light. */
export function supportsVoiceIsolation(): boolean {
  const c = navigator.mediaDevices?.getSupportedConstraints?.() as
    | Record<string, boolean>
    | undefined;
  return c?.["voiceIsolation"] === true;
}
