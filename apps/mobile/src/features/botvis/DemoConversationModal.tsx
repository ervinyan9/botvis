import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { StatusPill } from "../../components/StatusPill";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { CHAT_CONTENT_MAX_WIDTH } from "../../lib/layout";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { openSettings } from "../settings/settings-navigation";
import { BotvisMobileBotAvatar } from "./BotvisMobileBotAvatar";
import {
  appendDemoMessage,
  type DemoChatMessage,
  type DemoFileArtifact,
  getDemoBots,
  getDemoConversations,
  getDemoMessagesForBot,
  getDemoSuggestedPrompts,
  resolveDefaultDemoConversationId,
  resolveDemoApproval,
  setDemoChatBotId,
  useDemoWorkspaceRevision,
} from "./demoWorkspace";
import { formatShortClockTime, useBotvisMobileLocale, useBotvisMobileText } from "./i18n";

export type DemoConversationRouteParams = {
  readonly botId: string;
  readonly conversationId?: string | undefined;
};

function DemoFilePreviewSheet(props: {
  readonly file: DemoFileArtifact | null;
  readonly onClose: () => void;
}) {
  const t = useBotvisMobileText();
  const [copied, setCopied] = useState(false);

  if (!props.file) return null;
  const { file } = props;
  const lines = file.content.split("\n").map((text, index) => ({
    lineNumber: index + 1,
    text,
  }));

  const handleCopy = async () => {
    void Haptics.selectionAsync().catch(() => {});
    await Clipboard.setStringAsync(file.content).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      onRequestClose={props.onClose}
    >
      <SafeAreaProvider style={{ flex: 1 }}>
        <View className="flex-1 bg-sheet">
          <SafeAreaView style={{ flex: 1 }}>
            <SheetHeader
              presentation="inline"
              title={file.name}
              subtitle={file.path}
              onClose={props.onClose}
              accessibilityLabel={t("Close file preview", "关闭文件预览")}
            />

            <View className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-2.5">
              <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
                <View className="rounded-md bg-subtle px-2 py-0.5">
                  <Text className="font-mono text-2xs uppercase text-foreground-secondary">
                    {file.language}
                  </Text>
                </View>
                {typeof file.additions === "number" && file.additions > 0 ? (
                  <Text className="font-mono text-2xs font-t3-semibold text-adaptive-emerald-700-300">
                    +{file.additions}
                  </Text>
                ) : null}
                {typeof file.deletions === "number" && file.deletions > 0 ? (
                  <Text className="font-mono text-2xs font-t3-semibold text-danger-foreground">
                    -{file.deletions}
                  </Text>
                ) : null}
                <Text
                  textRole="caption"
                  className="min-w-0 shrink text-foreground-muted"
                  numberOfLines={1}
                >
                  {file.summary}
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("Copy snippet", "复制片段")}
                onPress={() => void handleCopy()}
                className="flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-1 active:opacity-75"
              >
                <SymbolView
                  name={copied ? "checkmark" : "doc.on.doc"}
                  size={12}
                  tintColorClassName="accent-foreground"
                />
                <Text textRole="micro" className="font-t3-medium text-foreground">
                  {copied ? t("Copied", "已复制") : t("Copy", "复制")}
                </Text>
              </Pressable>
            </View>

            <ScrollView
              className="flex-1"
              contentContainerStyle={{ padding: 14, paddingBottom: 28 }}
            >
              <View className="overflow-hidden rounded-[16px] border border-border-subtle bg-card">
                {lines.map((entry) => {
                  const line = entry.text;
                  const isAdd =
                    file.language === "diff" && line.startsWith("+") && !line.startsWith("+++");
                  const isDel =
                    file.language === "diff" && line.startsWith("-") && !line.startsWith("---");
                  const isHunk = file.language === "diff" && line.startsWith("@@");
                  return (
                    <View
                      key={`${file.id}-line-${entry.lineNumber}`}
                      className={cn(
                        "flex-row items-start px-3 py-0.5",
                        isAdd && "bg-adaptive-emerald-500-a12-a16",
                        isDel && "bg-danger/70",
                        isHunk && "bg-subtle/80",
                      )}
                    >
                      <Text className="mr-3 w-6 shrink-0 text-right font-mono text-2xs tabular-nums text-foreground-tertiary">
                        {entry.lineNumber}
                      </Text>
                      <Text
                        className={cn(
                          "min-w-0 flex-1 font-mono text-xs leading-5",
                          isAdd
                            ? "text-adaptive-emerald-700-300"
                            : isDel
                              ? "text-danger-foreground"
                              : isHunk
                                ? "font-t3-semibold text-primary-text"
                                : "text-foreground",
                        )}
                      >
                        {line.length > 0 ? line : " "}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <Text textRole="caption" className="mt-3 text-center text-foreground-tertiary">
                {t(
                  "Sample offline file preview from Demo Workspace.",
                  "当前展示为演示空间的离线示例文件预览。",
                )}
              </Text>
            </ScrollView>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}

function DemoConversationContent(props: {
  readonly botId: string | null;
  readonly botAvatar?: string | null | undefined;
  readonly botName: string;
  readonly conversationId?: string | null | undefined;
  readonly onConnectHost: () => void;
  readonly bottomInset?: number | undefined;
}) {
  const t = useBotvisMobileText();
  const locale = useBotvisMobileLocale();
  const revision = useDemoWorkspaceRevision();
  const [draft, setDraft] = useState("");
  const [previewFile, setPreviewFile] = useState<DemoFileArtifact | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const activeBotId = props.botId ?? "demo-bot-botvis";
  const resolvedConversationId =
    props.conversationId?.trim() || resolveDefaultDemoConversationId(activeBotId);
  // Depend on revision so local approvals/messages refresh cleanly.
  const messages: ReadonlyArray<DemoChatMessage> =
    revision >= 0 ? getDemoMessagesForBot(activeBotId, resolvedConversationId) : [];
  const suggestedPrompts = getDemoSuggestedPrompts(activeBotId, locale);

  const sendPrompt = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    appendDemoMessage(activeBotId, trimmed, resolvedConversationId);
    setDraft("");
    requestAnimationFrame(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    });
  };

  const handleApprovalDecision = (messageId: string, decision: "approved" | "dismissed") => {
    void Haptics.notificationAsync(
      decision === "approved"
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Warning,
    ).catch(() => {});
    resolveDemoApproval(activeBotId, messageId, decision, resolvedConversationId);
    requestAnimationFrame(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    });
  };

  const formatMessageClock = (msg: DemoChatMessage): string => {
    if (msg.createdAt) {
      const parsed = new Date(msg.createdAt);
      if (!Number.isNaN(parsed.getTime())) {
        return formatShortClockTime(parsed, locale);
      }
    }
    return msg.timestamp;
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: 14,
          paddingVertical: 14,
          gap: 12,
          width: "100%",
          maxWidth: CHAT_CONTENT_MAX_WIDTH,
          alignSelf: "center",
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="flex-row items-center justify-between gap-2 rounded-[16px] border border-border-subtle bg-card px-3 py-2.5">
          <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
            <BotvisMobileBotAvatar
              avatar={props.botAvatar}
              botId={activeBotId}
              size={30}
              state="idle"
            />
            <View className="min-w-0 flex-1">
              <Text
                textRole="footnote"
                numberOfLines={1}
                className="font-t3-semibold text-foreground"
              >
                {t("Offline Demo Preview", "离线演示预览")}
              </Text>
              <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
                {t(
                  "Inspect sample diffs or try a prompt below",
                  "点击示例文件看代码差异，或在下方体验对话",
                )}
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              props.onConnectHost();
            }}
            className="shrink-0 rounded-full bg-primary px-3 py-1.5 active:opacity-80"
          >
            <Text textRole="micro" className="font-t3-semibold text-primary-foreground">
              {t("Connect", "连接主机")}
            </Text>
          </Pressable>
        </View>

        {messages.map((msg) => {
          const isUser = msg.role === "user";
          return (
            <View
              key={msg.id}
              className={cn(
                "max-w-[90%] rounded-[18px] px-3.5 py-2.5",
                isUser ? "self-end bg-primary" : "self-start border border-border-subtle bg-card",
              )}
            >
              {msg.badge || msg.meta ? (
                <View className="mb-1.5 flex-row flex-wrap items-center justify-between gap-2">
                  {msg.badge ? (
                    <View
                      className={cn(
                        "rounded-full px-2 py-0.5",
                        isUser ? "bg-white/15" : "bg-subtle",
                      )}
                    >
                      <Text
                        textRole="micro"
                        className={cn(
                          "font-t3-semibold",
                          isUser ? "text-primary-foreground" : "text-foreground-secondary",
                        )}
                      >
                        {msg.badge}
                      </Text>
                    </View>
                  ) : null}
                  {msg.meta ? (
                    <Text
                      className={cn(
                        "font-mono text-2xs tabular-nums",
                        isUser ? "text-primary-foreground/80" : "text-foreground-tertiary",
                      )}
                    >
                      {msg.meta}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              <Text
                textRole="body"
                className={cn(
                  "leading-relaxed",
                  isUser ? "text-primary-foreground" : "text-foreground",
                )}
              >
                {msg.text}
              </Text>

              {msg.files && msg.files.length > 0 ? (
                <View className="mt-2.5 gap-1.5">
                  {msg.files.map((file) => (
                    <Pressable
                      key={file.id}
                      accessibilityRole="button"
                      accessibilityLabel={t(
                        "Open sample file {name}",
                        "打开示例文件 {name}",
                      ).replace("{name}", file.name)}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => {});
                        setPreviewFile(file);
                      }}
                      className="flex-row items-center gap-2 rounded-xl border border-border-subtle bg-screen px-2.5 py-2 active:opacity-75"
                    >
                      <SymbolView
                        name={file.language === "diff" ? "file.diff" : "doc.text"}
                        size={14}
                        tintColorClassName="accent-primary-text"
                      />
                      <View className="min-w-0 flex-1">
                        <Text
                          textRole="caption"
                          numberOfLines={1}
                          className="font-mono font-t3-medium text-foreground"
                        >
                          {file.name}
                        </Text>
                        <Text className="text-2xs text-foreground-tertiary" numberOfLines={1}>
                          {file.summary}
                        </Text>
                      </View>
                      <View className="shrink-0 flex-row items-center gap-1">
                        {typeof file.additions === "number" && file.additions > 0 ? (
                          <Text className="font-mono text-2xs font-t3-semibold text-adaptive-emerald-700-300">
                            +{file.additions}
                          </Text>
                        ) : null}
                        {typeof file.deletions === "number" && file.deletions > 0 ? (
                          <Text className="font-mono text-2xs font-t3-semibold text-danger-foreground">
                            -{file.deletions}
                          </Text>
                        ) : null}
                        <SymbolView
                          name="chevron.right"
                          size={10}
                          tintColorClassName="accent-chevron"
                          type="monochrome"
                        />
                      </View>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {msg.approval ? (
                <View className="mt-2.5 gap-2 rounded-xl border border-border bg-screen p-3">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text
                      textRole="footnote"
                      numberOfLines={1}
                      className="min-w-0 flex-1 font-t3-semibold text-foreground"
                    >
                      {msg.approval.title}
                    </Text>
                    <StatusPill
                      size="compact"
                      label={
                        msg.approval.status === "approved"
                          ? t("Approved", "已批准")
                          : msg.approval.status === "dismissed"
                            ? t("Dismissed", "已忽略")
                            : t("Pending", "待确认")
                      }
                      pillClassName={
                        msg.approval.status === "approved"
                          ? "bg-adaptive-emerald-500-a12-a16"
                          : msg.approval.status === "dismissed"
                            ? "bg-subtle"
                            : "bg-adaptive-amber-500-a12-a16"
                      }
                      textClassName={
                        msg.approval.status === "approved"
                          ? "text-adaptive-emerald-700-300"
                          : msg.approval.status === "dismissed"
                            ? "text-foreground-muted"
                            : "text-adaptive-amber-700-300"
                      }
                    />
                  </View>
                  <Text textRole="caption" className="leading-relaxed text-foreground-muted">
                    {msg.approval.detail}
                  </Text>
                  <Text className="font-mono text-2xs text-foreground-tertiary">
                    {t("Scope: {scope}", "范围：{scope}").replace(
                      "{scope}",
                      msg.approval.targetLabel,
                    )}
                  </Text>
                  {msg.approval.status === "pending" ? (
                    <View className="flex-row items-center gap-2 pt-0.5">
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => handleApprovalDecision(msg.id, "approved")}
                        className="flex-1 items-center rounded-full bg-primary py-2 active:opacity-80"
                      >
                        <Text
                          textRole="caption"
                          className="font-t3-semibold text-primary-foreground"
                        >
                          {t("Approve (Demo)", "批准（演示）")}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => handleApprovalDecision(msg.id, "dismissed")}
                        className="flex-1 items-center rounded-full bg-subtle py-2 active:opacity-80"
                      >
                        <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                          {t("Dismiss", "忽略")}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ) : null}

              <Text
                textRole="micro"
                className={cn(
                  "mt-1.5 self-end tabular-nums",
                  isUser ? "text-primary-foreground/75" : "text-foreground-tertiary",
                )}
              >
                {formatMessageClock(msg)}
              </Text>
            </View>
          );
        })}
      </ScrollView>

      <View
        className="border-t border-border-subtle bg-screen pt-2"
        style={{ paddingBottom: Math.max(props.bottomInset ?? 0, 12) }}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: 14,
            paddingBottom: 8,
            gap: 8,
          }}
        >
          {suggestedPrompts.map((prompt) => (
            <Pressable
              key={prompt}
              accessibilityRole="button"
              onPress={() => sendPrompt(prompt)}
              className="rounded-full border border-border-subtle bg-card px-3 py-1.5 active:opacity-75"
            >
              <Text textRole="caption" className="font-t3-medium text-foreground-secondary">
                {prompt}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View
          className="w-full flex-row items-center gap-2 self-center px-3.5"
          style={{ maxWidth: CHAT_CONTENT_MAX_WIDTH }}
        >
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t(
              "Try asking {bot} in demo mode...",
              "在演示模式中向 {bot} 发一条消息...",
            ).replace("{bot}", props.botName)}
            placeholderTextColor="#8e8e93"
            returnKeyType="send"
            onSubmitEditing={() => sendPrompt(draft)}
            className="flex-1 rounded-full border border-border-subtle bg-card px-4 py-2.5 text-[15px] text-foreground"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Send", "发送")}
            onPress={() => sendPrompt(draft)}
            disabled={!draft.trim()}
            className={cn(
              "size-10 items-center justify-center rounded-full",
              draft.trim() ? "bg-primary" : "bg-subtle",
            )}
          >
            <SymbolView
              name="arrow.up"
              size={16}
              tintColorClassName={draft.trim() ? "accent-primary-foreground" : "accent-icon-muted"}
            />
          </Pressable>
        </View>
      </View>

      <DemoFilePreviewSheet file={previewFile} onClose={() => setPreviewFile(null)} />
    </KeyboardAvoidingView>
  );
}

/**
 * Full-page Demo Conversation screen rendered directly inside the right detail column on iPad
 * split view (just like PC) and pushed onto the navigation stack on iPhone.
 */
export function DemoConversationRouteScreen({
  route,
}: StaticScreenProps<DemoConversationRouteParams>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { layout } = useAdaptiveWorkspaceLayout();
  const t = useBotvisMobileText();
  const revision = useDemoWorkspaceRevision();
  const botId = route.params?.botId ?? "demo-bot-botvis";
  const conversationId = route.params?.conversationId;
  const bots = revision >= 0 ? getDemoBots() : [];
  const bot = bots.find((candidate) => candidate.id === botId) ?? bots[0] ?? null;
  const conv = conversationId
    ? (getDemoConversations().find((item) => item.id === conversationId) ?? null)
    : null;
  const title = bot?.name ?? "Botvis";
  const subtitle = conv?.title
    ? conv.title
    : bot?.customRoleLabel
      ? `${bot.customRoleLabel} · ${t("Demo Workspace", "演示空间")}`
      : t("Demo Workspace · Offline preview", "演示空间 · 离线预览");

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={title}
        subtitle={subtitle}
        onBack={
          layout.usesSplitView
            ? undefined
            : () => {
                setDemoChatBotId(null);
                if (navigation.canGoBack()) navigation.goBack();
                else navigation.dispatch(StackActions.replace("Home"));
              }
        }
      />
      <ScreenContent surface="screen">
        <DemoConversationContent
          key={`${bot?.id ?? botId}:${conversationId ?? "default"}`}
          botId={bot?.id ?? botId}
          botAvatar={bot?.avatar}
          botName={title}
          conversationId={conversationId}
          bottomInset={insets.bottom}
          onConnectHost={() => openSettings(navigation, "SettingsEnvironmentNew")}
        />
      </ScreenContent>
    </View>
  );
}

export function DemoConversationModal(props: {
  readonly visible: boolean;
  readonly botId: string | null;
  readonly botAvatar?: string | null | undefined;
  readonly conversationId?: string | null | undefined;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly onClose: () => void;
  readonly onConnectHost: () => void;
}) {
  const t = useBotvisMobileText();

  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      {props.visible ? (
        <SafeAreaProvider style={{ flex: 1 }}>
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom"]}>
              <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-3">
                <View className="min-w-0 flex-1 pr-3">
                  <Text
                    textRole="headline"
                    numberOfLines={1}
                    className="font-t3-bold text-foreground"
                  >
                    {props.title}
                  </Text>
                  <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
                    {props.subtitle ?? t("Demo Workspace · Offline preview", "演示空间 · 离线预览")}
                  </Text>
                </View>
                <Pressable
                  onPress={props.onClose}
                  accessibilityRole="button"
                  accessibilityLabel={t("Close", "关闭")}
                  className="size-8 items-center justify-center rounded-full bg-subtle active:opacity-75"
                >
                  <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
                </Pressable>
              </View>
              <DemoConversationContent
                key={`${props.botId ?? "empty"}:${props.conversationId ?? "default"}`}
                botId={props.botId}
                botAvatar={props.botAvatar}
                botName={props.title}
                conversationId={props.conversationId}
                onConnectHost={() => {
                  props.onClose();
                  props.onConnectHost();
                }}
              />
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      ) : null}
    </Modal>
  );
}
