/**
 * One-time code scorer.
 *
 * `selectOTP` is adapted from Raycast's official Messages extension
 * (https://github.com/raycast/extensions/blob/main/extensions/messages/src/helpers.ts, MIT).
 * It scores every 4–10 digit number (or `123-456` group) by its surroundings: a code label
 * before ("code", "verification", "OTP is") or after ("is your code") scores 2, a "use/enter"
 * hint scores 1; numbers after "ending in", "account", "ref", "call", or a `+` are skipped.
 * Among equal scores the longer, later code wins.
 */
export function selectOTP(text: string): string | null {
  const codeLabel =
    /\b(?:code|passcode|otp|pin|verification|one[- ]time)(?:\s+for\s+(?:(?:your|the|this)\s+)?account)?(?:\s+is)?[\s:=#-]*$/i;
  const codeLabelAfter =
    /^\s+(?:is\s+)?(?:your|the)\s+(?:(?:one[- ]time|verification|security)\s+)*(?:code|passcode|otp|pin)\b/i;
  const useLabel = /\b(?:use|enter|is)[\s:=#-]*$/i;
  const expiry =
    /^[ \t]+\d{1,3}(?::[0-5]\d\b|[ \t-]*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|days?)\b)/i;
  const otherNumberLabel =
    /\b(?:ending\s+(?:in|with)|last\s+(?:4|four)(?:\s+digits)?|acct\.?|account|ref\.?|reference|call|phone|tel\.?)(?:\s+(?:number|no\.?|is))?[\s:#*•(-]*$/i;

  let bestCode: string | null = null;
  let bestScore = -1;

  // Keep grouped numbers intact unless a code is followed by a duration or countdown.
  for (const match of text.matchAll(
    /\b\d+(?:(?:[-./+]|\)[ \t]*|[ \t]+)\d+)*\b/g,
  )) {
    const [group] = match;
    const index = match.index ?? 0;
    const before = text.slice(0, index);
    const hasCodeLabel = codeLabel.test(before);
    const hasUseLabel = useLabel.test(before);
    const [first] = group.split(/[ \t]/, 1);
    const afterFirst = text.slice(index + first.length);
    const number =
      (hasCodeLabel || hasUseLabel) && expiry.test(afterFirst) ? first : group;
    if (!/^(?:\d{4,10}|\d{3,}-\d{3,})$/.test(number)) continue;

    const code = number.replace("-", "");
    if (code.length > 10) continue;

    const after = text.slice(index + number.length);
    if (
      before.endsWith("+") ||
      (!hasCodeLabel && otherNumberLabel.test(before))
    )
      continue;

    const score =
      hasCodeLabel || codeLabelAfter.test(after) ? 2 : hasUseLabel ? 1 : 0;
    // A 3-4 split is also a local phone number, so require a code hint.
    if (score === 0 && /^\d{3}-\d{4}$/.test(number)) continue;

    if (
      score > bestScore ||
      (score === bestScore && code.length >= (bestCode?.length ?? 0))
    ) {
      bestCode = code;
      bestScore = score;
    }
  }

  return bestCode;
}

export interface OtpSource {
  text: string;
  handle: string;
  date: Date;
}

/** A code found in a recent incoming message. */
export interface OtpCandidate {
  code: string;
  text: string;
  handle: string;
  /** Unix milliseconds. */
  date: number;
}

/**
 * The best code per message, messages given newest first. Messages without a code are dropped and
 * identical codes are deduplicated, keeping the newest.
 */
export function otpCandidates(messages: OtpSource[]): OtpCandidate[] {
  const seen = new Set<string>();
  const result: OtpCandidate[] = [];
  for (const message of messages) {
    const code = selectOTP(message.text);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    result.push({
      code,
      text: message.text,
      handle: message.handle,
      date: message.date.getTime(),
    });
  }
  return result;
}
