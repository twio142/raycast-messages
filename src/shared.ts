import fs from "node:fs";
import {
  Color,
  Icon,
  Image,
  List,
  Toast,
  getPreferenceValues,
  open,
  showToast,
} from "@raycast/api";
import { initialsAvatar } from "./lib/avatars.ts";
import type { Contact } from "./lib/contacts.ts";
import { SqliteError } from "./lib/sqlite.ts";

export interface Preferences {
  defaultCountryCode: string;
}

export function preferences(): Preferences {
  return getPreferenceValues<Preferences>();
}

export const FULL_DISK_ACCESS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isPermissionError(error: unknown): boolean {
  return error instanceof SqliteError && error.permission;
}

/** The text shown in an empty view for a load error. */
export function errorTitle(error: unknown): string {
  return isPermissionError(error)
    ? "Full Disk Access required"
    : errorMessage(error);
}

/** Failure toast; for missing Full Disk Access, with an action that opens the right settings pane. */
export async function showLoadError(error: unknown): Promise<void> {
  if (isPermissionError(error)) {
    await showToast({
      style: Toast.Style.Failure,
      title: "Full Disk Access required",
      message:
        "Grant it in System Settings → Privacy & Security → Full Disk Access.",
      primaryAction: {
        title: "Open Privacy Settings",
        onAction: () => {
          void open(FULL_DISK_ACCESS_URL);
        },
      },
    });
    return;
  }
  await showToast({
    style: Toast.Style.Failure,
    title: "Could not read Messages",
    message: errorMessage(error),
  });
}

const dataUrls = new Map<string, string | null>();

/**
 * The file as a `data:` URL, cached per run. Tinycast draws icons loaded from a file path at 76% of
 * the slot, like app icons (`ExtensionIconCache.extent`), but draws `data:` URLs at full size.
 */
function fileDataUrl(file: string, mime: string): string | undefined {
  let url = dataUrls.get(file);
  if (url === undefined) {
    try {
      url = `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
    } catch {
      url = null;
    }
    dataUrls.set(file, url);
  }
  return url ?? undefined;
}

/** Contact photo, else an initials avatar, else a generic person icon. */
export function avatarIcon(
  handle: string,
  contact: Contact | undefined,
): Image.ImageLike {
  const photo =
    contact?.photoPath && fileDataUrl(contact.photoPath, "image/jpeg");
  if (photo) return { source: photo, mask: Image.Mask.Circle };
  const png =
    contact?.initialsPath && fileDataUrl(contact.initialsPath, "image/png");
  if (png) return { source: png };
  const svg = contact
    ? initialsAvatar(contact.initials, contact.colorKey || handle)
    : undefined;
  return svg ? { source: svg } : Icon.Person;
}

export const ME_ICON: Image.ImageLike = {
  source: Icon.PersonCircle,
  tintColor: Color.Blue,
};

export const UNREAD_ACCESSORY: List.Item.Accessory = {
  icon: { source: Icon.Dot, tintColor: Color.Blue },
  tooltip: "Unread",
};

/** `imessage://<handle>` for iMessage chats, `sms:<handle>` otherwise. */
export function messagesUrl(handle: string, service: string): string {
  return service === "iMessage" ? `imessage://${handle}` : `sms:${handle}`;
}
