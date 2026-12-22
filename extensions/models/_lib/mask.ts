/**
 * Hides log lines that look like they hold a secret. GitHub already replaces
 * the secrets it knows with `***`; this is for the ones it doesn't.
 *
 * @module
 */

/** What stands in for a hidden line. */
export const HIDDEN = "(line hidden: it looks like it holds a secret)";

/** Values that are secrets by their shape alone. */
const SHAPES = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}/,
  /hooks\.slack\.com\/services\/\S+/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{10,}/,
  /\bnpm_[A-Za-z0-9]{30,}/,
  /\bglpat-[A-Za-z0-9_-]{16,}/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\bey[A-Za-z0-9_-]{10,}\.ey[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  // An Authorization header, whatever its scheme.
  /\bauthorization["']?\s*[:=]\s*["']?(?:(?:token|basic|bearer|digest|negotiate|apikey|api-key)\s+(?!\*{3}|\$|<|\{\{)[^\s"',;]{8,}|(?:[A-Za-z-]+\s+)?(?!\$|<|\{\{)(?:(?=[^\s"',;]*\d)[^\s"',;*]{8,}|[^\s"',;*]{16,}))/i,
  /\b(?:bearer|basic)\s+[A-Za-z0-9+/._~-]{16,}/i,
  // A login in a URL: user:password@, or one long token as the user.
  /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@]*:(?!\*{3})[^\s/@]+@/i,
  /\b[a-z][a-z0-9+.-]{0,30}:\/\/[A-Za-z0-9_-]{20,}@/i,
];

/** A named value: `DB_PASSWORD=…`, `"api_key": "…"`, `--token …`. */
const NAMED =
  /(?:^|[^A-Za-z0-9])[A-Za-z0-9_-]{0,100}?(password|passwd|passphrase|pwd|(?<=[_-])pass|secret|token|(?:api|access|private|account|storage|signing|encryption|shared)[_-]?key|credentials?)["']?(\s*[:=]\s*|\s+)(?:"([^"]*)"|'([^']*)'|([^\s"',;]+))/gi;

/** Words that follow such a name in an ordinary message. */
const ORDINARY =
  /^(?:required|missing|invalid|expired|undefined|null|none|empty|true|false|string|number|boolean|unknown|object|not|is|was|has|the|must|unset|redacted|punc|incorrect|wrong|denied|rejected|failed)$/i;

const KEY_START = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
/** A place where a value is kept, not the value. */
const IN_CODE =
  /^(?:process\.env|import\.meta|env|secrets|vars|os\.environ)\b[.[]/;

/** What can stand between a key's first and last line. */
const IN_KEY =
  /^\s*[A-Za-z0-9+/=]*\s*$|[A-Za-z0-9+/]{40,}|^\s*(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset): /;
/** One full line of a key's body, when its first line isn't there. */
const KEY_BODY =
  /^\s*(?=\S*[a-z])(?=\S*[A-Z])(?=\S*\d)[A-Za-z0-9+/]{60,}={0,2}\s*$/;

function namesASecret(line: string): boolean {
  for (const m of line.matchAll(NAMED)) {
    const quoted = m[3] ?? m[4];
    const value = quoted ?? m[5];
    // A reference to a value, or one already masked, holds nothing.
    if (!value || /^(?:\*{3}|\$|<|\{\{)/.test(value)) continue;
    if (
      ORDINARY.test(value.replace(/[.,;:!)\]}]+$/, "")) ||
      !/[A-Za-z0-9]/.test(value)
    ) continue;
    // `tests_pass: 12` is a count.
    if (/^pass$/i.test(m[1]) && /^[\d.]+%?$/.test(value)) continue;
    const isPassword = /^pass|^pwd/i.test(m[1]);
    // `--token abc`: only after a flag does a space stand for `=`.
    if (!/[:=]/.test(m[2])) {
      const name = m[0].slice(
        0,
        m[0].toLowerCase().indexOf(m[1].toLowerCase()),
      );
      if (/--[\w-]*$/.test(name) && value.length >= 6) return true;
      continue;
    }
    if (isPassword && value.length >= 4) return true;
    // `NAME=value`, `some_name = value` and a line that is only `NAME: value`
    // are settings, whatever the value looks like. So is `clientSecret=value`,
    // but `token=value` only as a flag or in a URL's query: elsewhere it is
    // mostly code or a parser's message.
    const name = m[0].slice(0, m[0].indexOf(m[2], m[0].search(/[A-Za-z0-9]/)))
      .replace(/^[^A-Za-z0-9?&]+|["']$/g, "");
    if (IN_CODE.test(value)) continue;
    if (/^[A-Z][A-Z0-9_]*$/.test(name) && m[2] === "=") {
      if (value.length >= 6 && !/^\d{1,7}$/.test(value)) return true;
      continue;
    }
    if (value.length < 8) continue;
    if (/\d/.test(value) || quoted !== undefined) return true;
    const alone = /^\s*[A-Z][A-Z0-9_]*: \S+\s*$/.test(line);
    const compound = /[A-Za-z0-9][_-][A-Za-z]/.test(name) && /=/.test(m[2]);
    const joined = m[2] === "=" &&
      (!/^token$/i.test(name) || /--token=/i.test(line));
    const inQuery = /^[?&]/.test(m[0]);
    if ((alone || compound || joined || inQuery) && !/[()]/.test(value)) {
      return true;
    }
  }
  return false;
}

function holdsSecret(line: string): boolean {
  return SHAPES.some((s) => s.test(line)) || KEY_BODY.test(line) ||
    namesASecret(line);
}

/**
 * The same lines, with each that looks like it holds a secret replaced whole.
 * Give it whole lines in order: a private key runs over several.
 */
export function hideSecrets(lines: string[]): string[] {
  const lastEnd = lines.findLastIndex((l) => KEY_END.test(l));
  let inKey = false;
  return lines.map((line, i) => {
    if (KEY_START.test(line)) inKey = true;
    // With no end to come, the start was only mentioned or the log was cut:
    // the key stops where a line can't be part of one.
    else if (inKey && i > lastEnd && !IN_KEY.test(line)) inKey = false;
    const hide = inKey || holdsSecret(line);
    if (KEY_END.test(line)) inKey = false;
    return hide ? HIDDEN : line;
  });
}
