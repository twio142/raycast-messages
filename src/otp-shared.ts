import { Clipboard, closeMainWindow, showHUD } from "@raycast/api";
import { loadIncomingSince } from "./lib/db.ts";
import { otpCandidates, type OtpCandidate } from "./lib/otp.ts";

export const OTP_WINDOW_MS = 5 * 60 * 1000;

export const NO_OTP_TITLE = "No OTP code in the last 5 minutes";

/** Codes from incoming messages of the last 5 minutes, newest first. */
export async function recentOtpCandidates(): Promise<OtpCandidate[]> {
  const messages = await loadIncomingSince(
    new Date(Date.now() - OTP_WINDOW_MS),
  );
  return otpCandidates(messages);
}

export async function pasteCode(code: string): Promise<void> {
  await closeMainWindow();
  await Clipboard.paste(code);
  await showHUD(`Pasted ${code}`);
}

/** What `paste-otp` hands to `pick-otp` when there are several codes. */
export interface PickOtpContext {
  candidates: OtpCandidate[];
}
