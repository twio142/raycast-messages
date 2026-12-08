import {
  Action,
  ActionPanel,
  Icon,
  List,
  type LaunchProps,
} from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import { EMPTY_BOOK, loadContacts, type ContactBook } from "./lib/contacts.ts";
import { firstLineOf, relativeTime } from "./lib/db.ts";
import type { OtpCandidate } from "./lib/otp.ts";
import {
  NO_OTP_TITLE,
  pasteCode,
  recentOtpCandidates,
  type PickOtpContext,
} from "./otp-shared.ts";
import { preferences, showLoadError } from "./shared.ts";

/**
 * Lists recent codes to choose from. `paste-otp` launches it with the candidates when there are
 * several; launched on its own, it loads them itself.
 */
export default function Command(
  props: LaunchProps<{ launchContext?: Partial<PickOtpContext> }>,
) {
  const given = props.launchContext?.candidates;
  const [candidates, setCandidates] = useState<OtpCandidate[]>(given ?? []);
  const [isLoading, setIsLoading] = useState(!given);
  const [contacts, setContacts] = useState<ContactBook>(EMPTY_BOOK);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      let found = given;
      if (!found) {
        try {
          found = await recentOtpCandidates();
        } catch (error) {
          setIsLoading(false);
          await showLoadError(error);
          return;
        }
        setCandidates(found);
        setIsLoading(false);
      }
      if (found.length > 0) {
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
      {!isLoading && <List.EmptyView icon={Icon.Key} title={NO_OTP_TITLE} />}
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
