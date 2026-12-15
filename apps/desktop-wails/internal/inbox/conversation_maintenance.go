package inbox

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/yaakua/botvis/apps/desktop-wails/internal/domain"
)

const (
	defaultScheduleAutoArchiveAfterDays = 7
	defaultCompactAfterDays             = 15
)

type conversationScanner interface {
	Scan(dest ...any) error
}

func scanConversationRow(row conversationScanner) (domain.Conversation, error) {
	var c domain.Conversation
	var botID, projectID, archivedAt, compactedAt, compactedSummary sql.NullString
	if err := row.Scan(
		&c.ID,
		&botID,
		&c.Title,
		&c.Scope,
		&projectID,
		&archivedAt,
		&compactedAt,
		&compactedSummary,
		&c.CreatedAt,
		&c.UpdatedAt,
	); err != nil {
		return domain.Conversation{}, err
	}
	if botID.Valid {
		v := botID.String
		c.BotID = &v
	}
	if projectID.Valid {
		v := projectID.String
		c.ProjectID = &v
	}
	if archivedAt.Valid {
		v := archivedAt.String
		c.ArchivedAt = &v
	}
	if compactedAt.Valid {
		v := compactedAt.String
		c.CompactedAt = &v
	}
	if compactedSummary.Valid {
		v := compactedSummary.String
		c.CompactedSummary = &v
	}
	return c, nil
}

// GetConversation returns a single conversation by ID.
func (s *Service) GetConversation(ctx context.Context, conversationID string) (domain.Conversation, error) {
	row := s.st.DB().QueryRowContext(
		ctx,
		`SELECT id, bot_id, title, scope, project_id, archived_at, compacted_at, compacted_summary, created_at, updated_at
		 FROM conversations WHERE id = ?`,
		strings.TrimSpace(conversationID),
	)
	c, err := scanConversationRow(row)
	if errors.Is(err, sql.ErrNoRows) {
		return domain.Conversation{}, domain.NewNotFoundError("conversation %q not found", conversationID)
	}
	if err != nil {
		return domain.Conversation{}, fmt.Errorf("get conversation: %w", err)
	}
	return c, nil
}

// ArchiveConversation marks a conversation as archived without altering its last-activity updated_at.
func (s *Service) ArchiveConversation(ctx context.Context, conversationID string) (domain.Conversation, error) {
	conv, err := s.GetConversation(ctx, conversationID)
	if err != nil {
		return domain.Conversation{}, err
	}
	if conv.ArchivedAt != nil {
		return conv, nil
	}
	nowISO := s.nowISO()
	if _, err := s.st.DB().ExecContext(
		ctx,
		"UPDATE conversations SET archived_at = ? WHERE id = ? AND archived_at IS NULL",
		nowISO,
		conv.ID,
	); err != nil {
		return domain.Conversation{}, fmt.Errorf("archive conversation: %w", err)
	}
	return s.GetConversation(ctx, conv.ID)
}

// UnarchiveConversation restores an archived conversation.
func (s *Service) UnarchiveConversation(ctx context.Context, conversationID string) (domain.Conversation, error) {
	conv, err := s.GetConversation(ctx, conversationID)
	if err != nil {
		return domain.Conversation{}, err
	}
	nowISO := s.nowISO()
	if _, err := s.st.DB().ExecContext(
		ctx,
		"UPDATE conversations SET archived_at = NULL, updated_at = ? WHERE id = ?",
		nowISO,
		conv.ID,
	); err != nil {
		return domain.Conversation{}, fmt.Errorf("unarchive conversation: %w", err)
	}
	return s.GetConversation(ctx, conv.ID)
}

func (s *Service) findPrimaryConversationIDs(ctx context.Context) (map[string]bool, error) {
	primaries := map[string]bool{"conv-default": true}
	rows, err := s.st.DB().QueryContext(
		ctx,
		`SELECT id, bot_id FROM conversations
		 WHERE id NOT LIKE 'conv_sched_%' AND bot_id IS NOT NULL
		 ORDER BY bot_id ASC, CASE WHEN id = 'conv-default' THEN 0 ELSE 1 END ASC, created_at ASC, rowid ASC`,
	)
	if err != nil {
		return primaries, err
	}
	defer rows.Close()
	seenBots := map[string]bool{}
	for rows.Next() {
		var id, botID string
		if err := rows.Scan(&id, &botID); err != nil {
			continue
		}
		if !seenBots[botID] {
			seenBots[botID] = true
			primaries[id] = true
		}
	}
	return primaries, rows.Err()
}

func (s *Service) findBusyConversationIDs(ctx context.Context) (map[string]bool, error) {
	busy := map[string]bool{}
	rows, err := s.st.DB().QueryContext(
		ctx,
		`SELECT DISTINCT conversation_id FROM approvals WHERE status = 'pending' AND conversation_id IS NOT NULL`,
	)
	if err == nil {
		for rows.Next() {
			var id string
			if rows.Scan(&id) == nil && id != "" {
				busy[id] = true
			}
		}
		rows.Close()
	}
	tRows, err := s.st.DB().QueryContext(
		ctx,
		`SELECT DISTINCT t.source_conversation_id
		 FROM tasks t
		 WHERE t.source_conversation_id IS NOT NULL
		   AND t.archived_at IS NULL
		   AND (
		     t.needs_action = 1
		     OR t.status IN ('in_progress', 'needs_user', 'approval')
		     OR EXISTS (
		       SELECT 1 FROM runs r
		       WHERE r.task_id = t.id
		         AND r.status IN ('queued', 'running', 'checkpointing', 'handoff')
		     )
		   )`,
	)
	if err == nil {
		for tRows.Next() {
			var id string
			if tRows.Scan(&id) == nil && id != "" {
				busy[id] = true
			}
		}
		tRows.Close()
	}
	return busy, nil
}

// BulkArchiveConversations archives multiple non-primary, non-busy conversations in a single pass.
func (s *Service) BulkArchiveConversations(ctx context.Context, input domain.BulkArchiveConversationsInput) (domain.BulkArchiveConversationsResult, error) {
	primaries, err := s.findPrimaryConversationIDs(ctx)
	if err != nil {
		return domain.BulkArchiveConversationsResult{}, err
	}
	busy, _ := s.findBusyConversationIDs(ctx)
	excluded := map[string]bool{}
	for _, id := range input.ExcludeConversationIDs {
		excluded[strings.TrimSpace(id)] = true
	}

	var candidates []string
	if len(input.ConversationIDs) > 0 {
		for _, id := range input.ConversationIDs {
			trimmed := strings.TrimSpace(id)
			if trimmed == "" || primaries[trimmed] || busy[trimmed] || excluded[trimmed] {
				continue
			}
			candidates = append(candidates, trimmed)
		}
	} else {
		convs, err := s.ListConversations(ctx, domain.ConversationFilter{
			BotID:           input.BotID,
			IncludeArchived: false,
		})
		if err != nil {
			return domain.BulkArchiveConversationsResult{}, err
		}
		onlySchedule := input.Scope == "schedule_read_idle"
		for _, c := range convs {
			if primaries[c.ID] || busy[c.ID] || excluded[c.ID] {
				continue
			}
			if onlySchedule && !strings.HasPrefix(c.ID, "conv_sched_") {
				continue
			}
			candidates = append(candidates, c.ID)
		}
	}

	nowISO := s.nowISO()
	archived := []domain.Conversation{}
	archivedIDs := []string{}
	for _, cid := range candidates {
		res, err := s.st.DB().ExecContext(
			ctx,
			"UPDATE conversations SET archived_at = ? WHERE id = ? AND archived_at IS NULL",
			nowISO,
			cid,
		)
		if err != nil {
			continue
		}
		if n, _ := res.RowsAffected(); n > 0 {
			if updated, err := s.GetConversation(ctx, cid); err == nil {
				archived = append(archived, updated)
				archivedIDs = append(archivedIDs, updated.ID)
			}
		}
	}

	return domain.BulkArchiveConversationsResult{
		ArchivedCount: len(archived),
		ArchivedIDs:   archivedIDs,
		Conversations: archived,
	}, nil
}

func truncateRunes(s string, max int) string {
	cleaned := strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
	if utf8.RuneCountInString(cleaned) <= max {
		return cleaned
	}
	runes := []rune(cleaned)
	return strings.TrimSpace(string(runes[:max-1])) + "…"
}

func (s *Service) buildConversationSummary(ctx context.Context, conv domain.Conversation) string {
	rows, err := s.st.DB().QueryContext(
		ctx,
		`SELECT sender_type, content FROM conversation_messages WHERE conversation_id = ? ORDER BY sequence ASC`,
		conv.ID,
	)
	if err != nil {
		return truncateRunes(conv.Title, 200)
	}
	defer rows.Close()
	var firstUser, lastAssistant string
	for rows.Next() {
		var sender string
		var content sql.NullString
		if rows.Scan(&sender, &content) != nil || !content.Valid {
			continue
		}
		text := strings.TrimSpace(content.String)
		if text == "" {
			continue
		}
		if sender == "user" && firstUser == "" {
			firstUser = truncateRunes(text, 180)
		} else if sender == "bot" || sender == "system" {
			lastAssistant = truncateRunes(text, 360)
		}
	}
	var parts []string
	if firstUser != "" {
		parts = append(parts, "Request: "+firstUser)
	}
	if lastAssistant != "" {
		parts = append(parts, "Summary: "+lastAssistant)
	}
	if len(parts) == 0 {
		return truncateRunes(conv.Title, 200)
	}
	return truncateRunes(strings.Join(parts, "\n"), 700)
}

func (s *Service) inspectDBStorage(ctx context.Context) (dbBytes int64, reclaimableBytes int64, autoVacuum int) {
	var pageCount, freelistCount, pageSize int64
	_ = s.st.DB().QueryRowContext(ctx, "PRAGMA page_count").Scan(&pageCount)
	_ = s.st.DB().QueryRowContext(ctx, "PRAGMA freelist_count").Scan(&freelistCount)
	_ = s.st.DB().QueryRowContext(ctx, "PRAGMA page_size").Scan(&pageSize)
	_ = s.st.DB().QueryRowContext(ctx, "PRAGMA auto_vacuum").Scan(&autoVacuum)
	return pageCount * pageSize, freelistCount * pageSize, autoVacuum
}

// GetConversationMaintenanceStatus returns conversation counts and storage size accounting.
func (s *Service) GetConversationMaintenanceStatus(ctx context.Context) (domain.ConversationMaintenanceStatus, error) {
	var total, active, archived, compacted int
	err := s.st.DB().QueryRowContext(
		ctx,
		`SELECT
		   COUNT(*),
		   COALESCE(SUM(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END), 0),
		   COALESCE(SUM(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END), 0),
		   COALESCE(SUM(CASE WHEN compacted_at IS NOT NULL THEN 1 ELSE 0 END), 0)
		 FROM conversations`,
	).Scan(&total, &active, &archived, &compacted)
	if err != nil {
		return domain.ConversationMaintenanceStatus{}, fmt.Errorf("query conversation maintenance stats: %w", err)
	}
	dbBytes, reclaimableBytes, _ := s.inspectDBStorage(ctx)
	s.mu.RLock()
	var lastReport *domain.ConversationMaintenanceReport
	if s.lastMaintenanceReport != nil {
		cp := *s.lastMaintenanceReport
		lastReport = &cp
	}
	s.mu.RUnlock()
	return domain.ConversationMaintenanceStatus{
		TotalConversations:     total,
		ActiveConversations:    active,
		ArchivedConversations:  archived,
		CompactedConversations: compacted,
		DatabaseBytes:          dbBytes,
		ReclaimableBytes:       reclaimableBytes,
		LastReport:             lastReport,
	}, nil
}

// RunConversationMaintenance auto-archives stale conversations, compacts cold ones preserving summaries, and reclaims SQLite space.
func (s *Service) RunConversationMaintenance(ctx context.Context, input domain.RunConversationMaintenanceInput) (domain.ConversationMaintenanceReport, error) {
	trigger := strings.TrimSpace(input.Trigger)
	if trigger != "automatic" && trigger != "manual" {
		trigger = "manual"
	}
	schedDays := defaultScheduleAutoArchiveAfterDays
	if input.ScheduleAutoArchiveAfterDays != nil {
		schedDays = *input.ScheduleAutoArchiveAfterDays
	}
	convDays := 0
	if input.ConversationAutoArchiveAfterDays != nil {
		convDays = *input.ConversationAutoArchiveAfterDays
	}
	compactDays := defaultCompactAfterDays
	if input.CompactAfterDays != nil {
		compactDays = *input.CompactAfterDays
	}

	now := s.now().UTC()
	nowISO := now.Format(time.RFC3339Nano)
	primaries, err := s.findPrimaryConversationIDs(ctx)
	if err != nil {
		return domain.ConversationMaintenanceReport{}, err
	}
	busy, _ := s.findBusyConversationIDs(ctx)

	all, err := s.ListConversations(ctx, domain.ConversationFilter{IncludeArchived: true})
	if err != nil {
		return domain.ConversationMaintenanceReport{}, err
	}

	archivedCount := 0
	compactedCount := 0
	purgedMessageCount := 0
	purgedOccurrenceCount := 0

	schedCutoff := now.Add(-time.Duration(schedDays) * 24 * time.Hour).Format(time.RFC3339Nano)
	convCutoff := now.Add(-time.Duration(convDays) * 24 * time.Hour).Format(time.RFC3339Nano)
	compactCutoff := now.Add(-time.Duration(compactDays) * 24 * time.Hour).Format(time.RFC3339Nano)

	for _, c := range all {
		if c.ArchivedAt != nil || primaries[c.ID] || busy[c.ID] {
			continue
		}
		isSched := strings.HasPrefix(c.ID, "conv_sched_")
		shouldArchive := (isSched && schedDays > 0 && c.UpdatedAt <= schedCutoff) ||
			(!isSched && convDays > 0 && c.UpdatedAt <= convCutoff)
		if !shouldArchive {
			continue
		}
		if res, err := s.st.DB().ExecContext(
			ctx,
			"UPDATE conversations SET archived_at = ? WHERE id = ? AND archived_at IS NULL",
			nowISO,
			c.ID,
		); err == nil {
			if n, _ := res.RowsAffected(); n > 0 {
				archivedCount++
			}
		}
	}

	if compactDays > 0 {
		refreshed, err := s.ListConversations(ctx, domain.ConversationFilter{ArchivedOnly: true})
		if err == nil {
			for _, c := range refreshed {
				if c.CompactedAt != nil || primaries[c.ID] || busy[c.ID] {
					continue
				}
				if c.UpdatedAt > compactCutoff {
					continue
				}
				summary := s.buildConversationSummary(ctx, c)
				delRes, err := s.st.DB().ExecContext(ctx, "DELETE FROM conversation_messages WHERE conversation_id = ?", c.ID)
				if err != nil {
					continue
				}
				if n, _ := delRes.RowsAffected(); n > 0 {
					purgedMessageCount += int(n)
				}
				if _, err := s.st.DB().ExecContext(
					ctx,
					`UPDATE conversations SET compacted_at = ?, compacted_summary = ? WHERE id = ?`,
					nowISO,
					summary,
					c.ID,
				); err == nil {
					compactedCount++
				}
			}
		}

		if occRes, err := s.st.DB().ExecContext(
			ctx,
			`DELETE FROM schedule_occurrences
			 WHERE status IN ('completed', 'failed', 'skipped', 'canceled')
			   AND COALESCE(completed_at, started_at, scheduled_at) <= ?`,
			compactCutoff,
		); err == nil {
			if n, _ := occRes.RowsAffected(); n > 0 {
				purgedOccurrenceCount = int(n)
			}
		}
	}

	beforeBytes, reclaimableBefore, autoVacuum := s.inspectDBStorage(ctx)
	if autoVacuum == 2 && reclaimableBefore > 0 {
		_, _ = s.st.DB().ExecContext(ctx, "PRAGMA incremental_vacuum(512)")
		_, _ = s.st.DB().ExecContext(ctx, "PRAGMA wal_checkpoint(PASSIVE)")
	} else if (trigger == "manual" || purgedMessageCount > 0 || purgedOccurrenceCount > 0) && reclaimableBefore > 0 {
		_, _ = s.st.DB().ExecContext(ctx, "PRAGMA auto_vacuum = INCREMENTAL")
		_, _ = s.st.DB().ExecContext(ctx, "VACUUM")
		_, _ = s.st.DB().ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
	}
	afterBytes, reclaimableAfter, _ := s.inspectDBStorage(ctx)
	reclaimed := beforeBytes - afterBytes
	if reclaimed < 0 {
		reclaimed = 0
	}

	report := domain.ConversationMaintenanceReport{
		Trigger:               trigger,
		RanAt:                 nowISO,
		ArchivedCount:         archivedCount,
		CompactedCount:        compactedCount,
		PurgedMessageCount:    purgedMessageCount,
		PurgedHostThreadCount: 0,
		PurgedOccurrenceCount: purgedOccurrenceCount,
		ReclaimedBytes:        reclaimed,
		DatabaseBytes:         afterBytes,
		ReclaimableBytes:      reclaimableAfter,
	}
	s.mu.Lock()
	reportCopy := report
	s.lastMaintenanceReport = &reportCopy
	s.mu.Unlock()
	return report, nil
}
