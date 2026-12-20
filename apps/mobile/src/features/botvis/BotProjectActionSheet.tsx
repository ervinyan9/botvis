import * as Haptics from "expo-haptics";
import { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { useBotvisMobileText } from "./i18n";
import {
  filterAndSortProjectActionProjects,
  resolveInitialProjectActionSelection,
} from "./threadContext.logic";
import type { BotProjectActionProposal, BotProjectExecutionMode, ProjectInstance } from "./types";

export interface BotProjectActionSheetProps {
  readonly visible: boolean;
  readonly actorName: string;
  readonly proposal: BotProjectActionProposal | null;
  readonly messageId: string | null;
  readonly projects: ReadonlyArray<ProjectInstance>;
  readonly submitting: boolean;
  readonly canOperateThread: boolean;
  readonly onClose: () => void;
  readonly onConfirm: (
    projectIds: ReadonlyArray<string>,
    executionMode: BotProjectExecutionMode,
  ) => void;
  readonly onCancelAction: () => void;
}

export function BotProjectActionSheet(props: BotProjectActionSheetProps) {
  const { visible, proposal, messageId, onClose } = props;
  const resetKey = proposal && messageId ? `${messageId}:${proposal.status}` : "empty";

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === "ios" ? "pageSheet" : "fullScreen"}
      onRequestClose={onClose}
    >
      {visible && proposal && messageId ? (
        <BotProjectActionSheetBody key={resetKey} {...props} proposal={proposal} />
      ) : null}
    </Modal>
  );
}

interface BotProjectActionSheetBodyProps extends Omit<BotProjectActionSheetProps, "proposal"> {
  readonly proposal: BotProjectActionProposal;
}

function BotProjectActionSheetBody(props: BotProjectActionSheetBodyProps) {
  const {
    actorName,
    proposal,
    projects,
    submitting,
    canOperateThread,
    onClose,
    onConfirm,
    onCancelAction,
  } = props;
  const t = useBotvisMobileText();
  const isSingle = proposal.selectionMode === "single";

  const activeProjects = useMemo(
    () => projects.filter((project) => project.status === "active"),
    [projects],
  );
  const suggestedSet = useMemo(
    () => new Set(proposal.suggestedProjectIds),
    [proposal.suggestedProjectIds],
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    resolveInitialProjectActionSelection({
      projects,
      suggestedProjectIds: proposal.suggestedProjectIds,
      selectionMode: proposal.selectionMode,
    }),
  );
  const [executionMode, setExecutionMode] = useState<BotProjectExecutionMode>(
    () => proposal.executionMode ?? "per_project",
  );
  const [filterText, setFilterText] = useState("");

  const filteredProjects = useMemo(
    () =>
      filterAndSortProjectActionProjects({
        projects,
        suggestedProjectIds: proposal.suggestedProjectIds,
        filterText,
      }),
    [filterText, projects, proposal.suggestedProjectIds],
  );

  const toggleProject = (projectId: string) => {
    if (submitting || !canOperateThread) return;
    void Haptics.selectionAsync();
    if (isSingle) {
      setSelectedIds((prev) => (prev[0] === projectId ? [] : [projectId]));
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId],
    );
  };

  const sheetTitle = isSingle
    ? t("Confirm Target Project", "确认要操作的项目")
    : t("Confirm Target Projects", "确认要发起会话的项目");

  const effectiveExecutionMode: BotProjectExecutionMode =
    selectedIds.length <= 1 ? "single_session" : executionMode;

  const canSubmit = canOperateThread && !submitting && selectedIds.length > 0;

  return (
    <SafeAreaProvider style={{ flex: 1 }}>
      <View className="flex-1 bg-sheet">
        <SafeAreaView
          edges={Platform.OS === "ios" ? ["bottom"] : ["top", "bottom"]}
          style={{ flex: 1 }}
        >
          <SheetHeader
            presentation="inline"
            title={sheetTitle}
            onClose={onClose}
            dismissDisabled={submitting}
            accessibilityLabel={t("Close", "关闭")}
          />

          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            className="flex-1"
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              className="flex-1"
              contentContainerClassName="gap-3.5 px-4 pt-3 pb-6"
            >
              <Text textRole="footnote" className="leading-5 text-foreground-secondary">
                {t(
                  `${actorName} detected an operation that needs to run on project workspace(s). Confirm which project(s) to include.`,
                  `${actorName} 识别到需要进入项目执行操作，请确认具体要操作哪些项目。`,
                )}
              </Text>

              <View className="gap-1.5 rounded-2xl border border-border-subtle bg-card p-3.5">
                <Text textRole="body" className="font-t3-semibold text-foreground">
                  {proposal.title}
                </Text>
                {proposal.reason ? (
                  <Text textRole="footnote" className="leading-5 text-foreground-secondary">
                    {proposal.reason}
                  </Text>
                ) : null}
              </View>

              <View className="flex-row items-center justify-between gap-2">
                <Text textRole="caption" className="font-t3-medium text-foreground-secondary">
                  {t(
                    `Selected ${selectedIds.length} of ${activeProjects.length}`,
                    `已选 ${selectedIds.length} / ${activeProjects.length} 个项目`,
                  )}
                </Text>
                {!isSingle && activeProjects.length > 0 ? (
                  <View className="flex-row items-center gap-2">
                    <Pressable
                      accessibilityRole="button"
                      disabled={submitting || !canOperateThread}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedIds(activeProjects.map((project) => project.id));
                      }}
                      className={cn(
                        "rounded-lg bg-subtle px-2.5 py-1 active:opacity-75",
                        (submitting || !canOperateThread) && "opacity-50",
                      )}
                    >
                      <Text textRole="micro" className="font-t3-medium text-foreground">
                        {t("Select all", "全选")}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={submitting || !canOperateThread || selectedIds.length === 0}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedIds([]);
                      }}
                      className={cn(
                        "rounded-lg bg-subtle px-2.5 py-1 active:opacity-75",
                        (submitting || !canOperateThread || selectedIds.length === 0) &&
                          "opacity-50",
                      )}
                    >
                      <Text textRole="micro" className="font-t3-medium text-foreground">
                        {t("Clear", "清空")}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>

              {activeProjects.length > 6 ? (
                <TextInput
                  value={filterText}
                  onChangeText={setFilterText}
                  editable={!submitting}
                  placeholder={t("Filter projects by name or path…", "按项目名或路径筛选…")}
                  placeholderTextColor="#8e8e93"
                  className="rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm text-foreground"
                />
              ) : null}

              <View className="gap-2">
                {filteredProjects.length === 0 ? (
                  <View className="items-center rounded-2xl border border-dashed border-border bg-card/50 p-5">
                    <Text textRole="footnote" className="text-foreground-secondary">
                      {t("No matching active projects found.", "没有找到匹配的活跃项目。")}
                    </Text>
                  </View>
                ) : (
                  filteredProjects.map((project) => {
                    const isSelected = selectedIds.includes(project.id);
                    const isRecommended = suggestedSet.has(project.id);
                    return (
                      <Pressable
                        key={project.id}
                        accessibilityRole={isSingle ? "radio" : "checkbox"}
                        accessibilityState={{ checked: isSelected, disabled: submitting }}
                        disabled={submitting || !canOperateThread}
                        onPress={() => toggleProject(project.id)}
                        className={cn(
                          "flex-row items-start gap-3 rounded-2xl border px-3.5 py-3 active:opacity-80",
                          isSelected
                            ? "border-amber-500/60 bg-amber-500/[0.08]"
                            : "border-border-subtle bg-card",
                          (submitting || !canOperateThread) && "opacity-60",
                        )}
                      >
                        <View
                          className={cn(
                            "mt-0.5 size-5 shrink-0 items-center justify-center border",
                            isSingle ? "rounded-full" : "rounded-md",
                            isSelected ? "border-amber-500 bg-amber-500" : "border-border bg-sheet",
                          )}
                        >
                          {isSelected ? (
                            isSingle ? (
                              <View className="size-2 rounded-full bg-white" />
                            ) : (
                              <SymbolView name="checkmark" size={11} tintColor="#ffffff" />
                            )
                          ) : null}
                        </View>

                        <View className="min-w-0 flex-1 gap-1">
                          <View className="flex-row flex-wrap items-center gap-1.5">
                            <SymbolView
                              name="folder"
                              size={13}
                              tintColorClassName="accent-icon-muted"
                            />
                            <Text
                              textRole="footnote"
                              numberOfLines={1}
                              className="font-t3-semibold text-foreground"
                            >
                              {project.name}
                            </Text>
                            {isRecommended ? (
                              <View className="rounded-full bg-adaptive-amber-500-a12-a16 px-2 py-0.5">
                                <Text
                                  textRole="micro"
                                  className="font-t3-medium text-adaptive-amber-700-300"
                                >
                                  {t("Suggested", "AI 推荐")}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          <Text
                            textRole="micro"
                            numberOfLines={1}
                            className="text-foreground-tertiary"
                          >
                            {project.realPath}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })
                )}
              </View>

              {selectedIds.length > 1 ? (
                <View className="gap-2 rounded-2xl border border-border-subtle bg-card p-3.5">
                  <Text textRole="caption" className="font-t3-semibold text-foreground-secondary">
                    {t("Execution mode", "执行方式")}
                  </Text>
                  <View className="flex-row gap-2">
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityState={{ checked: executionMode === "per_project" }}
                      disabled={submitting || !canOperateThread}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setExecutionMode("per_project");
                      }}
                      className={cn(
                        "flex-1 gap-0.5 rounded-xl border px-3 py-2.5 active:opacity-80",
                        executionMode === "per_project"
                          ? "border-amber-500/60 bg-amber-500/[0.08]"
                          : "border-border-subtle bg-sheet",
                      )}
                    >
                      <Text textRole="micro" className="font-t3-semibold text-foreground">
                        {t("One session per project", "按项目拆分子任务")}
                      </Text>
                      <Text textRole="micro" className="text-foreground-tertiary">
                        {t("Best for larger changes", "适合改动较大或各自独立")}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityState={{ checked: executionMode === "single_session" }}
                      disabled={submitting || !canOperateThread}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setExecutionMode("single_session");
                      }}
                      className={cn(
                        "flex-1 gap-0.5 rounded-xl border px-3 py-2.5 active:opacity-80",
                        executionMode === "single_session"
                          ? "border-amber-500/60 bg-amber-500/[0.08]"
                          : "border-border-subtle bg-sheet",
                      )}
                    >
                      <Text textRole="micro" className="font-t3-semibold text-foreground">
                        {t("Single combined session", "单会话统一处理")}
                      </Text>
                      <Text textRole="micro" className="text-foreground-tertiary">
                        {t("Best for small uniform edits", "适合多项目小改动")}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </ScrollView>

            <View className="flex-row items-center gap-2.5 border-t border-border-subtle bg-sheet px-4 pt-3 pb-3">
              <Pressable
                accessibilityRole="button"
                disabled={submitting || !canOperateThread}
                onPress={onCancelAction}
                className={cn(
                  "flex-1 items-center justify-center rounded-xl border border-border bg-card py-3 active:opacity-80",
                  (submitting || !canOperateThread) && "opacity-50",
                )}
              >
                <Text textRole="footnote" className="font-t3-medium text-foreground">
                  {t("Cancel", "取消，继续对话")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={!canSubmit}
                onPress={() => onConfirm(selectedIds, effectiveExecutionMode)}
                className={cn(
                  "flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-amber-500 py-3 active:opacity-80",
                  !canSubmit && "opacity-50",
                )}
              >
                {submitting ? <AppActivityIndicator size="small" color="#ffffff" /> : null}
                <Text textRole="footnote" className="font-t3-bold text-white">
                  {submitting
                    ? t("Starting…", "发起中…")
                    : t(
                        `Confirm (${selectedIds.length})`,
                        `确认操作（${selectedIds.length} 个项目）`,
                      )}
                </Text>
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    </SafeAreaProvider>
  );
}
