// Long answers, shaped for chat apps.

// Splits at a blank line, else a line end, else a space, so nothing is cut in half.
export function pieces(text, max = 3800) {
  const out = [];
  while (text.length > max) {
    const part = text.slice(0, max), at = [part.lastIndexOf('\n\n'), part.lastIndexOf('\n'), part.lastIndexOf(' ')].find(i => i > max / 2) ?? max;
    out.push(text.slice(0, at).trimEnd());
    text = text.slice(at).trimStart();
  }
  return text ? [...out, text] : out;
}

// WhatsApp shows *this* as bold by itself. Telegram needs it marked up, with everything else made safe first.
export const telegramHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/(^|[\s(])\*(?=\S)([^*\n]{1,200})(?<=\S)\*(?=[\s.,:;!?)]|$)/g, '$1<b>$2</b>');
