import { LaunchType, launchCommand, showHUD } from "@raycast/api";
import type { OtpCandidate } from "./lib/otp.ts";
import {
  NO_OTP_TITLE,
  pasteCode,
  recentOtpCandidates,
  type PickOtpContext,
} from "./otp-shared.ts";
import { showLoadError } from "./shared.ts";

/** One code: paste it. Several: open `pick-otp` with them. None: say so in a HUD. */
export default async function Command() {
  let found: OtpCandidate[];
  try {
    found = await recentOtpCandidates();
  } catch (error) {
    await showLoadError(error);
    return;
  }
  if (found.length === 0) {
    await showHUD(NO_OTP_TITLE);
    return;
  }
  if (found.length === 1) {
    await pasteCode(found[0].code);
    return;
  }
  const context: PickOtpContext = { candidates: found };
  await launchCommand({
    name: "pick-otp",
    type: LaunchType.UserInitiated,
    context,
  });
}
