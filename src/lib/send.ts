import { firstLine, runProcess } from "./process.ts";

const OSASCRIPT = "/usr/bin/osascript";

/**
 * Sends to the chat by its guid, falling back to the handle as a participant of the iMessage
 * service, then the SMS service. Recipient and text arrive as `on run argv` arguments, so nothing
 * is interpolated into the script.
 *
 * Adapted from `sendMessage` in Raycast's official Messages extension
 * (https://github.com/raycast/extensions/blob/main/extensions/messages/src/helpers.ts, MIT),
 * which runs one script per lookup; here the fallbacks live in a single script.
 */
export const SEND_SCRIPT = `on run argv
  set chatGuid to item 1 of argv
  set recipientHandle to item 2 of argv
  set messageText to item 3 of argv
  set lastError to "No chat or recipient found"
  tell application "Messages"
    if chatGuid is not "" then
      try
        set targetChat to first chat whose id is chatGuid
        send messageText to targetChat
        return "OK"
      on error errMsg
        set lastError to errMsg
      end try
    end if
    if recipientHandle is not "" then
      try
        set targetService to first service whose service type = iMessage
        send messageText to participant recipientHandle of targetService
        return "OK"
      on error errMsg
        set lastError to errMsg
      end try
      try
        set targetService to first service whose service type = SMS
        send messageText to participant recipientHandle of targetService
        return "OK"
      on error errMsg
        set lastError to errMsg
      end try
    end if
  end tell
  error lastError
end run
`;

export async function sendMessage(
  target: { chatGuid: string; handle: string },
  text: string,
): Promise<void> {
  if (!text.trim()) throw new Error("Nothing to send");
  const result = await runProcess(
    OSASCRIPT,
    ["-", target.chatGuid, target.handle, text],
    {
      input: SEND_SCRIPT,
      timeout: 20000,
    },
  );
  if (result.code !== 0 || result.stdout.trim() !== "OK") {
    const message =
      firstLine(result.stderr) ||
      firstLine(result.stdout) ||
      `osascript exited with code ${result.code}`;
    // "execution error: <message> (-1743)" → "<message> (-1743)"
    throw new Error(message.replace(/^.*?execution error:\s*/, ""));
  }
}
