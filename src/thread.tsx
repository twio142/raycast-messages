import {
  Action,
  ActionPanel,
  Icon,
  List,
  LocalStorage,
  Toast,
  environment,
  showToast,
  Keyboard,
} from "@raycast/api";
import fs from "node:fs";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import type { ContactBook } from "./lib/contacts.ts";
import {
  firstLineOf,
  formatDate,
  isImage,
  loadMessages,
  loadReactions,
  type Attachment,
  type Chat,
  type Message,
} from "./lib/db.ts";
import {
  detailMarkdown,
  extractUrls,
  imagePreview,
  singleUrl,
  type QuotedMessage,
} from "./lib/markdown.ts";
import {
  reactionsDetail,
  reactionsText,
  reactionsTooltip,
  resolveReactions,
  type Reaction,
} from "./lib/reactions.ts";
import { sendMessage } from "./lib/send.ts";
import {
  ME_ICON,
  UNREAD_ACCESSORY,
  avatarIcon,
  errorMessage,
  errorTitle,
  messagesUrl,
  showLoadError,
} from "./shared.ts";

const SHOW_DETAIL_KEY = "thread.showDetail";

interface Props {
  chat: Chat;
  /** Display name of the chat (contact name or handle). */
  title: string;
  contacts: ContactBook;
  /** Called after a message was sent, so the chat list can reload. */
  onChange?: () => void;
}

/** `⚠︎` not delivered, `↩︎` reply, `🖼` image, `📎` other attachment, then the first line of the text. */
export function messageTitle(message: Message): string {
  const prefixes: string[] = [];
  if (message.failed) prefixes.push("⚠︎");
  if (message.replyTo) prefixes.push("↩︎");
  if (message.attachments.length > 0)
    prefixes.push(message.attachments.some(isImage) ? "🖼" : "📎");
  const lines = message.text.split("\n").filter((line) => line.trim());
  let text = firstLineOf(message.text);
  if (lines.length > 1) text += " …";
  if (!text && message.attachments.length > 0)
    text = message.attachments[0].name;
  return [...prefixes, text].filter(Boolean).join(" ");
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function status(message: Message): string {
  if (message.fromMe)
    return message.failed
      ? "Not delivered"
      : message.delivered
        ? "Delivered"
        : "Sent";
  return message.read ? "Read" : "Unread";
}

function truncate(text: string, length = 30): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > length ? `${single.slice(0, length - 1)}…` : single;
}

function existingAttachment(message: Message): Attachment | undefined {
  return message.attachments.find((a) => fs.existsSync(a.path));
}

export default function Thread({ chat, title, contacts, onChange }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [reactions, setReactions] = useState<Map<string, Reaction[]>>(
    new Map(),
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<unknown>();
  const [draft, setDraft] = useState("");
  const [showDetail, setShowDetail] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<number, string[]>>({});
  const pending = useRef(new Set<number>());
  const started = useRef(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const loaded = await loadMessages(chat.id);
      // Reactions are extra: if their query fails, still show the messages.
      const rows = await loadReactions(
        chat.id,
        loaded.map((m) => m.guid),
      ).catch(() => []);
      setMessages(loaded);
      setReactions(resolveReactions(rows));
      setError(undefined);
    } catch (e) {
      setError(e);
      await showLoadError(e);
    } finally {
      setIsLoading(false);
    }
  }, [chat.id]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load();
    LocalStorage.getItem<string>(SHOW_DETAIL_KEY).then(
      (value) => setShowDetail(value === "true"),
      () => undefined,
    );
  }, [load]);

  const toggleDetail = useCallback(() => {
    setShowDetail((value) => {
      void LocalStorage.setItem(SHOW_DETAIL_KEY, String(!value));
      return !value;
    });
  }, []);

  const byGuid = useMemo(
    () => new Map(messages.map((m) => [m.guid, m])),
    [messages],
  );

  const senderName = useCallback(
    (message: Message) => {
      if (message.fromMe) return "Me";
      const handle = message.handle || chat.handle;
      return contacts.lookup(handle)?.name ?? handle;
    },
    [chat.handle, contacts],
  );

  const reactorName = useCallback(
    (reaction: Reaction) => {
      if (reaction.fromMe) return "Me";
      const handle = reaction.handle || chat.handle;
      return contacts.lookup(handle)?.name ?? handle;
    },
    [chat.handle, contacts],
  );

  // Image previews are built lazily, for the selected message only, while the detail is shown.
  useEffect(() => {
    if (!showDetail) return;
    const id = selectedId ? Number(selectedId) : messages[0]?.id;
    const message = messages.find((m) => m.id === id);
    if (!message || previews[message.id] || pending.current.has(message.id))
      return;
    const images = message.attachments.filter(isImage);
    if (images.length === 0) return;
    pending.current.add(message.id);
    void Promise.all(
      images.map((a) =>
        imagePreview(a, environment.supportPath).catch(() => undefined),
      ),
    ).then((urls) => {
      pending.current.delete(message.id);
      setPreviews((p) => ({
        ...p,
        [message.id]: urls.filter((u): u is string => Boolean(u)),
      }));
    });
  }, [showDetail, selectedId, messages, previews]);

  const send = useCallback(async () => {
    const text = draft;
    if (!text.trim()) return;
    const toast = await showToast({
      style: Toast.Style.Animated,
      title: "Sending…",
    });
    try {
      await sendMessage(
        { chatGuid: chat.guid, handle: chat.isGroup ? "" : chat.handle },
        text,
      );
      setDraft("");
      toast.style = Toast.Style.Success;
      toast.title = "Sent";
      // Give Messages.app a moment to write the new row before reloading.
      await new Promise((resolve) => setTimeout(resolve, 700));
      await load();
      onChange?.();
    } catch (e) {
      toast.style = Toast.Style.Failure;
      toast.title = "Failed to send";
      toast.message = errorMessage(e);
    }
  }, [draft, chat, load, onChange]);

  const hasDraft = draft.trim().length > 0;
  const openUrl = messagesUrl(chat.handle, chat.service);

  const sendAction = hasDraft ? (
    <Action
      title={`Send "${truncate(draft)}"`}
      icon={Icon.Envelope}
      onAction={send}
    />
  ) : null;

  const commonActions = (
    <>
      <Action.Open
        title="Open in Messages"
        icon={Icon.AppWindow}
        target={openUrl}
        shortcut={Keyboard.Shortcut.Common.Open}
      />
      <Action
        title="Refresh"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={load}
      />
    </>
  );

  const renderItem = (message: Message) => {
    const handle = message.handle || chat.handle;
    const contact = message.fromMe ? undefined : contacts.lookup(handle);
    const url = singleUrl(message.text);
    const attachment = existingAttachment(message);
    const messageReactions = reactions.get(message.guid) ?? [];

    let primary: ReactElement | null = sendAction;
    if (!primary) {
      if (url) primary = <Action.OpenInBrowser title="Open Link" url={url} />;
      else if (message.text)
        primary = (
          <Action.CopyToClipboard title="Copy Message" content={message.text} />
        );
      else if (attachment)
        primary = (
          <Action.Open title="Open Attachment" target={attachment.path} />
        );
    }
    const primaryIsCopy = !hasDraft && !url && Boolean(message.text);

    let detail: ReactElement | undefined;
    if (showDetail) {
      const original = message.replyTo
        ? byGuid.get(message.replyTo)
        : undefined;
      const quote: QuotedMessage | undefined =
        original && original.text
          ? { sender: senderName(original), text: original.text }
          : undefined;
      const urls = extractUrls(message.text);
      detail = (
        <List.Item.Detail
          markdown={detailMarkdown(message.text, {
            quote,
            images: previews[message.id],
          })}
          metadata={
            <List.Item.Detail.Metadata>
              <List.Item.Detail.Metadata.Label
                title="From"
                text={
                  message.fromMe
                    ? "Me"
                    : contact
                      ? `${contact.name} (${handle})`
                      : handle
                }
              />
              <List.Item.Detail.Metadata.Label
                title="Date"
                text={formatDate(message.date, true)}
              />
              <List.Item.Detail.Metadata.Label
                title="Service"
                text={message.service || chat.service}
              />
              <List.Item.Detail.Metadata.Label
                title="Status"
                text={status(message)}
              />
              {messageReactions.length > 0 ? (
                <List.Item.Detail.Metadata.Label
                  title="Reactions"
                  text={reactionsDetail(messageReactions, reactorName)}
                />
              ) : null}
              {message.attachments.length > 0 ? (
                <List.Item.Detail.Metadata.Separator />
              ) : null}
              {message.attachments.map((a, i) => (
                <List.Item.Detail.Metadata.Label
                  key={`${a.guid}-${i}`}
                  title={a.name}
                  text={[a.mime || a.uti, formatSize(a.size)]
                    .filter(Boolean)
                    .join(", ")}
                />
              ))}
              {urls.length > 0 ? <List.Item.Detail.Metadata.Separator /> : null}
              {urls.map((u) => (
                <List.Item.Detail.Metadata.Link
                  key={u}
                  title="Link"
                  target={u}
                  text={u}
                />
              ))}
            </List.Item.Detail.Metadata>
          }
        />
      );
    }

    return (
      <List.Item
        key={message.id}
        id={String(message.id)}
        icon={
          message.fromMe
            ? contacts.me
              ? avatarIcon("", contacts.me)
              : ME_ICON
            : avatarIcon(handle, contact)
        }
        title={messageTitle(message)}
        accessories={[
          ...(!message.fromMe && !message.read ? [UNREAD_ACCESSORY] : []),
          ...(messageReactions.length > 0
            ? [
                {
                  text: reactionsText(messageReactions),
                  tooltip: reactionsTooltip(messageReactions, reactorName),
                },
              ]
            : []),
          { text: formatDate(message.date) },
        ]}
        detail={detail}
        actions={
          <ActionPanel>
            {primary ? (
              <ActionPanel.Section>{primary}</ActionPanel.Section>
            ) : null}
            <ActionPanel.Section>
              {message.text && !primaryIsCopy ? (
                <Action.CopyToClipboard
                  title="Copy Message"
                  content={message.text}
                  shortcut={{ modifiers: ["cmd"], key: "c" }}
                />
              ) : null}
              {attachment ? (
                <>
                  <Action.Open
                    title="Open Attachment"
                    target={attachment.path}
                    shortcut={Keyboard.Shortcut.Common.OpenWith}
                  />
                  <Action.ShowInFinder
                    path={attachment.path}
                    shortcut={{ modifiers: ["cmd", "shift"], key: "f" }}
                  />
                </>
              ) : null}
              {commonActions}
              <Action
                title="Toggle Details"
                icon={Icon.AppWindowSidebarRight}
                shortcut={{ modifiers: ["cmd"], key: "d" }}
                onAction={toggleDetail}
              />
            </ActionPanel.Section>
          </ActionPanel>
        }
      />
    );
  };

  return (
    <List
      navigationTitle={title}
      isLoading={isLoading}
      filtering={false}
      searchText={draft}
      onSearchTextChange={setDraft}
      searchBarPlaceholder="Type a reply…"
      isShowingDetail={showDetail && messages.length > 0}
      onSelectionChange={setSelectedId}
    >
      {error && messages.length === 0 ? (
        <List.EmptyView
          icon={Icon.Warning}
          title={errorTitle(error)}
          actions={
            <ActionPanel>
              {sendAction}
              {commonActions}
            </ActionPanel>
          }
        />
      ) : null}
      {!error && !isLoading && messages.length === 0 ? (
        <List.Item
          id="empty"
          icon={Icon.Message}
          title="No messages"
          actions={
            <ActionPanel>
              {sendAction}
              {commonActions}
            </ActionPanel>
          }
        />
      ) : null}
      {messages.map(renderItem)}
    </List>
  );
}
