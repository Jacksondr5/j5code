const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** A tool's output as the app's inspector prints it: two-space JSON, keys and strings tinted. */
export const highlightJson = (value: unknown) =>
  escape(JSON.stringify(value, null, 2)).replace(
    /("(?:[^"\\]|\\.)*")(\s*:)?/g,
    (_, text: string, colon?: string) =>
      colon ? `<span class="k">${text}</span>${colon}` : `<span class="s">${text}</span>`,
  );
