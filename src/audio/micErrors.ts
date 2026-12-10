/** Shown when the page has no getUserMedia at all: browsers hide it on insecure (http://) pages. */
export const NO_MIC_API = "This page can't use the microphone: it needs a secure (https://) address.";

/** A message a listener can act on, for a failed getUserMedia() (or MediaStreamSource) call. */
export function micErrorMessage(err: unknown): string {
  switch ((err as { name?: unknown } | null | undefined)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access was blocked. Allow it for this site in the browser settings, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found.';
    case 'NotReadableError':
    case 'AbortError':
      return "The microphone couldn't be started. Another app may be using it.";
    default:
      return `Couldn't start the microphone: ${err instanceof Error ? err.message : String(err)}`;
  }
}
