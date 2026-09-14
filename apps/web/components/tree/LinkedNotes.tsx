/** Keep family notes as plain text while making web sources accessible. */
export function LinkedNotes({ text }: { text: string }) {
  return text.split(/(https?:\/\/[^\s<>]+)/g).map((part, index) => {
    if (!/^https?:\/\//.test(part)) return part;

    let href = part.replace(/[.,;:!?]+$/, "");
    // A closing parenthesis belonging to the surrounding sentence is not
    // part of the URL; balanced parentheses within a URL are preserved.
    while (
      href.endsWith(")") &&
      (href.match(/\)/g)?.length ?? 0) > (href.match(/\(/g)?.length ?? 0)
    ) {
      href = href.slice(0, -1);
    }
    try {
      const url = new URL(href);
      if (!["http:", "https:"].includes(url.protocol)) return part;
    } catch {
      return part;
    }

    return (
      <span key={index}>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all text-blue-700 underline underline-offset-2 hover:text-blue-900"
        >
          {href}
        </a>
        {part.slice(href.length)}
      </span>
    );
  });
}
