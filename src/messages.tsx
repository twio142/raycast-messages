import {
  Action,
  ActionPanel,
  Icon,
  List,
  environment,
  Keyboard,
} from "@raycast/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EMPTY_BOOK, loadContacts, type ContactBook } from "./lib/contacts.ts";
import {
  firstLineOf,
  formatDate,
  isImage,
  loadChats,
  type Chat,
} from "./lib/db.ts";
import {
  UNREAD_ACCESSORY,
  avatarIcon,
  errorTitle,
  messagesUrl,
  preferences,
  showLoadError,
} from "./shared.ts";
import { rankBy } from "./lib/search.ts";
import Thread from "./thread.tsx";

interface State {
  chats: Chat[];
  contacts: ContactBook;
  isLoading: boolean;
  error?: unknown;
}

function chatSubtitle(chat: Chat): string {
  const line = firstLineOf(chat.lastText);
  if (line) return line;
  const [attachment] = chat.lastAttachments;
  if (!attachment) return "";
  return `${isImage(attachment) ? "🖼" : "📎"} ${attachment.name}`;
}

export default function Command() {
  const [state, setState] = useState<State>({
    chats: [],
    contacts: EMPTY_BOOK,
    isLoading: true,
  });
  const started = useRef(false);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, isLoading: true }));
    const { defaultCountryCode } = preferences();
    const contactsPromise = loadContacts({
      countryCode: defaultCountryCode,
      supportPath: environment.supportPath,
      assetsPath: environment.assetsPath,
    }).catch(() => EMPTY_BOOK);
    try {
      const [chats, contacts] = await Promise.all([
        loadChats(),
        contactsPromise,
      ]);
      setState({ chats, contacts, isLoading: false });
    } catch (error) {
      setState((s) => ({ ...s, isLoading: false, error }));
      await showLoadError(error);
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  const { chats, contacts, isLoading, error } = state;
  const [searchText, setSearchText] = useState("");

  const rows = useMemo(
    () =>
      chats.map((chat) => {
        const contact = contacts.lookup(chat.handle);
        return {
          chat,
          contact,
          title: contact?.name ?? chat.handle,
          subtitle: chatSubtitle(chat),
        };
      }),
    [chats, contacts],
  );

  const visible = useMemo(
    () =>
      rankBy(rows, searchText, (row) => ({
        name: row.title,
        keywords: row.contact?.keywords ?? [],
        handle: row.chat.handle,
        text: row.subtitle,
      })),
    [rows, searchText],
  );

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Search chats…"
      filtering={false}
      onSearchTextChange={setSearchText}
    >
      {searchText.trim() && chats.length > 0 ? (
        <List.EmptyView icon={Icon.MagnifyingGlass} title="No matching chats" />
      ) : error && chats.length === 0 ? (
        <List.EmptyView
          icon={Icon.Warning}
          title={errorTitle(error)}
          actions={
            <ActionPanel>
              <Action
                title="Refresh"
                icon={Icon.ArrowClockwise}
                onAction={load}
              />
            </ActionPanel>
          }
        />
      ) : (
        <List.EmptyView
          icon={Icon.Message}
          title="No chats in the last 3 months"
        />
      )}
      {visible.map(({ chat, contact, title, subtitle }) => {
        return (
          <List.Item
            key={chat.id}
            id={String(chat.id)}
            icon={avatarIcon(chat.handle, contact)}
            title={title}
            subtitle={subtitle}
            accessories={[
              ...(chat.unread ? [UNREAD_ACCESSORY] : []),
              { text: formatDate(chat.lastDate) },
            ]}
            actions={
              <ActionPanel>
                <ActionPanel.Section>
                  <Action.Push
                    title="Show Messages"
                    icon={Icon.Message}
                    target={
                      <Thread
                        chat={chat}
                        title={title}
                        contacts={contacts}
                        onChange={load}
                      />
                    }
                  />
                  <Action.Open
                    title="Open in Messages"
                    icon={Icon.AppWindow}
                    target={messagesUrl(chat.handle, chat.service)}
                    shortcut={Keyboard.Shortcut.Common.Open}
                  />
                  {chat.lastText ? (
                    <Action.CopyToClipboard
                      title="Copy Last Message"
                      content={chat.lastText}
                      shortcut={{ modifiers: ["cmd"], key: "c" }}
                    />
                  ) : null}
                </ActionPanel.Section>
                <ActionPanel.Section>
                  <Action
                    title="Refresh"
                    icon={Icon.ArrowClockwise}
                    shortcut={Keyboard.Shortcut.Common.Refresh}
                    onAction={load}
                  />
                </ActionPanel.Section>
              </ActionPanel>
            }
          />
        );
      })}
    </List>
  );
}
