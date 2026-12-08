export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;

  for (let index = 0; index < text.length; index += 1) {
    if (!".!?。！？".includes(text[index])) continue;

    let end = index + 1;
    while (end < text.length && /["'”’)\]`*_]/.test(text[end])) {
      end += 1;
    }

    if (end === text.length || /\s/.test(text[end])) {
      sentences.push(text.slice(start, end));
      start = end;
      index = end - 1;
    }
  }

  if (start < text.length) sentences.push(text.slice(start));
  return sentences.length > 0 ? sentences : [text];
}

export const sentenceRevealStyles = `
  .cm-word {
    display: inline-block;
    opacity: 0;
    animation: cm-word-reveal 260ms cubic-bezier(0.2, 0.7, 0.2, 1) both;
    animation-delay: var(--cm-word-delay, 0ms);
  }
  @keyframes cm-word-reveal {
    from { opacity: 0; transform: translateY(3px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .cm-word { animation: none; opacity: 1; transform: none; }
  }
`;

export const sentenceRevealScript = `
  const revealWords = Array.from(document.querySelectorAll(".cm-sentence"));
  let wordIndex = 0;
  revealWords.forEach((sentence) => {
    const parts = sentence.innerHTML.match(/<[^>]*>|[^<]+/g) || [];
    sentence.innerHTML = parts.map((part) => {
      if (part.startsWith("<")) return part;
      return part.split(/(\\s+)/).map((token) => {
        if (!token || /^\\s+$/.test(token)) return token;
        const delay = Math.min(wordIndex * 24, 1800);
        wordIndex += 1;
        return '<span class="cm-word" style="--cm-word-delay:' + delay + 'ms">' + token + '</span>';
      }).join("");
    }).join("");
  });
`;
