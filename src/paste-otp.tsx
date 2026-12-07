import {
  Action,
  ActionPanel,
  Clipboard,
  Icon,
  List,
  closeMainWindow,
  showHUD,
} from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import { EMPTY_BOOK, loadContacts, type ContactBook } from "./lib/contacts.ts";
import { firstLineOf, loadIncomingSince, relativeTime } from "./lib/db.ts";
import { otpCandidates, type OtpCandidate } from "./lib/otp.ts";
import { preferences, showLoadError } from "./shared.ts";

const OTP_WINDOW_MS = 5 * 60 * 1000;

async function pasteCode(code: string) {
  await closeMainWindow();
  await Clipboard.paste(code);
  await showHUD(`Pasted ${code}`);
}

/** One code: paste it right away. Several: let the user pick. None: say so. */
export default function Command() {
  const [candidates, setCandidates] = useState<OtpCandidate[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [contacts, setContacts] = useState<ContactBook>(EMPTY_BOOK);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      let found: OtpCandidate[];
      try {
        const messages = await loadIncomingSince(
          new Date(Date.now() - OTP_WINDOW_MS),
        );
        found = otpCandidates(messages);
      } catch (error) {
        setIsLoading(false);
        await showLoadError(error);
        return;
      }
      if (found.length === 1) {
        await pasteCode(found[0].code);
        return;
      }
      setCandidates(found);
      setIsLoading(false);
      if (found.length > 1) {
        // Names only: no avatars and no pinyin needed here.
        loadContacts({
          countryCode: preferences().defaultCountryCode,
          pinyin: false,
        }).then(setContacts, () => undefined);
      }
    })();
  }, []);

  const now = new Date();

  return (
    <List
      isLoading={isLoading}
      filtering={false}
      searchBarPlaceholder="Choose a code to paste"
    >
      {!isLoading && (
        <List.EmptyView
          icon={Icon.Key}
          title="No OTP code in the last 5 minutes"
        />
      )}
      {candidates.map((candidate) => {
        const sender =
          contacts.lookup(candidate.handle)?.name ?? candidate.handle;
        const id = `${candidate.code}-${candidate.date}`;
        return (
          <List.Item
            key={id}
            id={id}
            icon={Icon.Key}
            title={candidate.code}
            subtitle={firstLineOf(candidate.text)}
            accessories={[
              { text: sender },
              { text: relativeTime(new Date(candidate.date), now) },
            ]}
            actions={
              <ActionPanel>
                <Action
                  icon={Icon.Clipboard}
                  title="Paste Code"
                  onAction={() => pasteCode(candidate.code)}
                />
                <Action.CopyToClipboard
                  title="Copy Code"
                  content={candidate.code}
                  shortcut={{ modifiers: ["cmd"], key: "c" }}
                />
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}
