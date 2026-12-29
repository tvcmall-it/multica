package tickets

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

var ticketViewPreferenceContextPattern = regexp.MustCompile(`^tickets:(all|mine|submitted|project:[A-Za-z0-9_-]+)$`)

var ticketViewPreferenceModes = map[string]bool{"board": true, "list": true, "table": true, "swimlane": true}
var ticketViewPreferenceSorts = map[string]bool{"updated": true, "created": true, "priority": true, "due_date": true, "expected_launch": true, "title": true}
var ticketViewPreferenceDirections = map[string]bool{"asc": true, "desc": true}
var ticketViewPreferenceGroups = map[string]bool{"none": true, "status": true, "source": true, "assignee": true}
var ticketViewPreferenceColumns = map[string]bool{"priority": true, "description": true, "assignee": true, "dueDate": true, "expectedLaunch": true, "project": true, "type": true, "source": true, "version": true, "linkedIssues": true, "core": true}

func normalizeTicketViewPreferenceContext(contextKey string) (string, error) {
	contextKey = strings.TrimSpace(contextKey)
	if !ticketViewPreferenceContextPattern.MatchString(contextKey) {
		return "", badRequest("invalid_view_context", "context must identify a tickets scope or project")
	}
	return contextKey, nil
}

func normalizeTicketViewPreferencePrefs(input map[string]any) (map[string]any, error) {
	out := map[string]any{}
	copyString := func(key string, allowed map[string]bool) error {
		value, ok := input[key]
		if !ok {
			return nil
		}
		str, ok := value.(string)
		if !ok || !allowed[str] {
			return badRequest("invalid_view_preference", fmt.Sprintf("%s is not an allowed value", key))
		}
		out[key] = str
		return nil
	}
	if err := copyString("viewMode", ticketViewPreferenceModes); err != nil {
		return nil, err
	}
	if err := copyString("sortBy", ticketViewPreferenceSorts); err != nil {
		return nil, err
	}
	if err := copyString("sortDirection", ticketViewPreferenceDirections); err != nil {
		return nil, err
	}
	if err := copyString("swimlaneGrouping", ticketViewPreferenceGroups); err != nil {
		return nil, err
	}
	if err := copyString("tableGrouping", ticketViewPreferenceGroups); err != nil {
		return nil, err
	}
	if err := copyString("groupBy", ticketViewPreferenceGroups); err != nil {
		return nil, err
	}
	if sort, ok := input["sort"].(map[string]any); ok {
		normalized := map[string]any{}
		if value, present := sort["by"]; present {
			str, valid := value.(string)
			if !valid || !ticketViewPreferenceSorts[str] {
				return nil, badRequest("invalid_view_preference", "sort.by is not allowed")
			}
			normalized["by"] = str
		}
		if value, present := sort["direction"]; present {
			str, valid := value.(string)
			if !valid || !ticketViewPreferenceDirections[str] {
				return nil, badRequest("invalid_view_preference", "sort.direction is not allowed")
			}
			normalized["direction"] = str
		}
		out["sort"] = normalized
	}
	for _, key := range []string{"showLinkedIssues"} {
		if value, ok := input[key]; ok {
			boolValue, valid := value.(bool)
			if !valid {
				return nil, badRequest("invalid_view_preference", fmt.Sprintf("%s must be boolean", key))
			}
			out[key] = boolValue
		}
	}
	for _, key := range []string{"hiddenStatuses", "visibleColumns"} {
		value, ok := input[key]
		if !ok {
			continue
		}
		items, valid := value.([]any)
		if !valid {
			return nil, badRequest("invalid_view_preference", fmt.Sprintf("%s must be an array", key))
		}
		clean := make([]string, 0, len(items))
		for _, item := range items {
			str, valid := item.(string)
			if !valid || (key == "visibleColumns" && !ticketViewPreferenceColumns[str]) || (key == "hiddenStatuses" && !contains(ticketStatuses(), str)) {
				return nil, badRequest("invalid_view_preference", fmt.Sprintf("%s contains an unsupported value", key))
			}
			clean = append(clean, str)
		}
		out[key] = clean
	}
	if properties, ok := input["cardProperties"].(map[string]any); ok {
		clean := map[string]bool{}
		for key, value := range properties {
			if !ticketViewPreferenceColumns[key] {
				return nil, badRequest("invalid_view_preference", "cardProperties contains an unsupported column")
			}
			boolValue, valid := value.(bool)
			if !valid {
				return nil, badRequest("invalid_view_preference", "cardProperties values must be boolean")
			}
			clean[key] = boolValue
		}
		out["cardProperties"] = clean
	}
	return out, nil
}

func ticketStatuses() []string {
	return []string{TicketStatusPending, TicketStatusAccepted, TicketStatusScheduled, TicketStatusInProgress, TicketStatusLaunched, TicketStatusDeferred}
}

func (s *Service) GetTicketViewPreference(ctx context.Context, p Principal, contextKey string) (TicketViewPreference, error) {
	contextKey, err := normalizeTicketViewPreferenceContext(contextKey)
	if err != nil {
		return TicketViewPreference{}, err
	}
	prefs, updatedAt, err := s.store.GetTicketViewPreference(ctx, p.UserID, contextKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return TicketViewPreference{Context: contextKey, Prefs: map[string]any{}}, nil
	}
	if err != nil {
		return TicketViewPreference{}, err
	}
	return TicketViewPreference{Context: contextKey, Prefs: prefs, UpdatedAt: updatedAt}, nil
}

func (s *Service) PutTicketViewPreference(ctx context.Context, p Principal, contextKey string, prefs map[string]any) (TicketViewPreference, error) {
	contextKey, err := normalizeTicketViewPreferenceContext(contextKey)
	if err != nil {
		return TicketViewPreference{}, err
	}
	normalized, err := normalizeTicketViewPreferencePrefs(prefs)
	if err != nil {
		return TicketViewPreference{}, err
	}
	updatedAt, err := s.store.UpsertTicketViewPreference(ctx, p.UserID, contextKey, normalized)
	if err != nil {
		return TicketViewPreference{}, err
	}
	return TicketViewPreference{Context: contextKey, Prefs: normalized, UpdatedAt: updatedAt}, nil
}
