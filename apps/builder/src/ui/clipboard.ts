/** Message to show when copying did not work. */
export const COPY_FAILED = "Couldn’t copy to the clipboard. Select the text and copy it yourself.";

/** Copies `text`. Resolves false (never throws) when there is no clipboard or the browser refuses the write. */
export async function copyToClipboard(
  text: string,
  nav: { clipboard?: { writeText?: (t: string) => Promise<void> } } | undefined = typeof navigator === "undefined" ? undefined : navigator,
): Promise<boolean> {
  const write = nav?.clipboard?.writeText;
  if (!write) return false;
  try {
    await write.call(nav!.clipboard, text);
    return true;
  } catch {
    return false;
  }
}
