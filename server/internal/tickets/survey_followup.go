package tickets

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/dingtalklogin"
	"github.com/multica-ai/multica/server/internal/util"
)

const (
	surveyLaunchedStatus   = "launched"
	surveyTemplateVersion  = "v1"
	surveyDueDelay         = 14 * 24 * time.Hour
	surveyTokenTTL         = 30 * 24 * time.Hour
	surveyPollInterval     = time.Minute
	surveyDeliveryInterval = 15 * time.Second

	envSurveyDingTalkRobotCode = "DINGTALK_SURVEY_ROBOT_CODE"
	envSurveyDingTalkBaseURL   = "TICKET_SURVEY_BASE_URL"

	surveyDirectoryCacheTTL = 5 * time.Minute
	surveyDirectoryWorkers  = 8
	surveyDirectoryMaxDepts = 2000
	surveyDirectoryMaxPages = 50
)

var (
	errSurveyDingTalkNotConfigured = errors.New("DingTalk survey OpenAPI is not configured")
	errSurveyDingTalkRecipient     = errors.New("DingTalk survey recipient could not be resolved")
)

type surveyDingTalkSender struct {
	config      dingtalklogin.Config
	loginClient *dingtalklogin.Client
	httpClient  *http.Client
	robotCode   string
	now         func() time.Time

	mu              sync.Mutex
	appAccessToken  string
	appTokenExpires time.Time

	directoryMu       sync.Mutex
	directoryIndex    map[string][]string
	directoryExpires  time.Time
	mailLookupLimiter surveyOAPIRateLimiter
}

// surveyOAPIRateLimiter spaces directory API calls so a full org walk stays
// under DingTalk's per-interface QPS limit (40 requests/second).
type surveyOAPIRateLimiter struct {
	mu       sync.Mutex
	next     time.Time
	interval time.Duration
}

func (l *surveyOAPIRateLimiter) wait(ctx context.Context) error {
	l.mu.Lock()
	interval := l.interval
	if interval <= 0 {
		interval = 50 * time.Millisecond
	}
	now := time.Now()
	at := l.next
	if at.Before(now) {
		at = now
	}
	l.next = at.Add(interval)
	l.mu.Unlock()
	delay := time.Until(at)
	if delay <= 0 {
		return nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func newSurveyDingTalkSender(now func() time.Time) *surveyDingTalkSender {
	if now == nil {
		now = time.Now
	}
	httpClient := &http.Client{Timeout: 15 * time.Second}
	cfg := dingtalklogin.ConfigFromEnv()
	return &surveyDingTalkSender{
		config:      cfg,
		loginClient: dingtalklogin.NewClient(httpClient),
		httpClient:  httpClient,
		robotCode:   strings.TrimSpace(os.Getenv(envSurveyDingTalkRobotCode)),
		now:         now,
	}
}

func (s *surveyDingTalkSender) configured() bool {
	return s != nil && strings.TrimSpace(s.config.ClientID) != "" && strings.TrimSpace(s.config.ClientSecret) != ""
}

func (s *surveyDingTalkSender) appToken(ctx context.Context) (string, error) {
	if !s.configured() {
		return "", errSurveyDingTalkNotConfigured
	}
	s.mu.Lock()
	if s.appAccessToken != "" && s.appTokenExpires.After(s.now().Add(30*time.Second)) {
		token := s.appAccessToken
		s.mu.Unlock()
		return token, nil
	}
	s.mu.Unlock()
	token, err := s.loginClient.FetchAppAccessToken(ctx, s.config)
	if err != nil {
		return "", fmt.Errorf("DingTalk app token: %w", err)
	}
	ttl := time.Duration(token.ExpireIn) * time.Second
	if ttl <= 0 {
		ttl = time.Hour
	}
	s.mu.Lock()
	s.appAccessToken = token.AccessToken
	s.appTokenExpires = s.now().Add(ttl - 5*time.Minute)
	s.mu.Unlock()
	return token.AccessToken, nil
}

func (s *surveyDingTalkSender) resolveByEmail(ctx context.Context, email string) (string, error) {
	if !s.configured() {
		return "", errSurveyDingTalkNotConfigured
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" {
		return "", fmt.Errorf("%w: submitter email is empty", errSurveyDingTalkRecipient)
	}
	index, cached := s.cachedDirectoryIndex()
	if !cached {
		appToken, err := s.appToken(ctx)
		if err != nil {
			return "", err
		}
		index, err = s.loadDirectoryIndex(ctx, appToken)
		if err != nil {
			return "", fmt.Errorf("resolve DingTalk recipient by email: %w", err)
		}
		s.cacheDirectoryIndex(index)
	}
	ids := index[email]
	if len(ids) == 0 {
		return "", fmt.Errorf("%w: no exact DingTalk directory match for %q", errSurveyDingTalkRecipient, email)
	}
	if len(ids) > 1 {
		return "", fmt.Errorf("%w: email %q matched %d DingTalk users", errSurveyDingTalkRecipient, email, len(ids))
	}
	return ids[0], nil
}

type dingTalkDirectoryUser struct {
	UserID   string `json:"userid"`
	UnionID  string `json:"unionid"`
	Email    string `json:"email"`
	OrgEmail string `json:"org_email"`
}

func (s *surveyDingTalkSender) cachedDirectoryIndex() (map[string][]string, bool) {
	s.directoryMu.Lock()
	defer s.directoryMu.Unlock()
	now := s.now
	if now == nil {
		now = time.Now
	}
	if s.directoryIndex == nil || !now().Before(s.directoryExpires) {
		return nil, false
	}
	return s.directoryIndex, true
}

func (s *surveyDingTalkSender) cacheDirectoryIndex(index map[string][]string) {
	s.directoryMu.Lock()
	defer s.directoryMu.Unlock()
	now := s.now
	if now == nil {
		now = time.Now
	}
	s.directoryIndex = index
	s.directoryExpires = now().Add(surveyDirectoryCacheTTL)
}

// loadDirectoryIndex walks every department under the root department and
// indexes employees by lower-cased email and org_email. The DingTalk user/list
// API only returns one department's users at a time, and most organizations
// keep all employees in sub-departments.
func (s *surveyDingTalkSender) loadDirectoryIndex(ctx context.Context, appToken string) (map[string][]string, error) {
	deptIDs, err := s.walkDepartments(ctx, appToken)
	if err != nil {
		return nil, err
	}
	var mu sync.Mutex
	var firstErr error
	users := make([]dingTalkDirectoryUser, 0, 256)
	sem := make(chan struct{}, surveyDirectoryWorkers)
	var wg sync.WaitGroup
	for _, deptID := range deptIDs {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		wg.Add(1)
		go func(deptID int64) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			cursor := int64(0)
			for page := 0; page < surveyDirectoryMaxPages; page++ {
				var result struct {
					HasMore    bool                    `json:"has_more"`
					NextCursor int64                   `json:"next_cursor"`
					List       []dingTalkDirectoryUser `json:"list"`
				}
				if callErr := s.callOAPI(ctx, appToken, "/topapi/v2/user/list", map[string]any{
					"dept_id": deptID,
					"cursor":  cursor,
					"size":    int64(100),
				}, &result); callErr != nil {
					mu.Lock()
					if firstErr == nil {
						firstErr = callErr
					}
					mu.Unlock()
					return
				}
				mu.Lock()
				users = append(users, result.List...)
				mu.Unlock()
				if !result.HasMore || result.NextCursor == cursor {
					return
				}
				cursor = result.NextCursor
			}
		}(deptID)
	}
	wg.Wait()
	if firstErr != nil {
		return nil, firstErr
	}
	sets := make(map[string]map[string]struct{})
	unionSets := make(map[string]map[string]struct{})
	addTo := func(target map[string]map[string]struct{}, email, id string) {
		if email == "" || id == "" {
			return
		}
		if target[email] == nil {
			target[email] = make(map[string]struct{})
		}
		target[email][id] = struct{}{}
	}
	for _, user := range users {
		emails := make([]string, 0, 2)
		for _, raw := range []string{user.Email, user.OrgEmail} {
			if email := strings.ToLower(strings.TrimSpace(raw)); email != "" {
				emails = append(emails, email)
			}
		}
		if id := strings.TrimSpace(user.UserID); id != "" {
			for _, email := range emails {
				addTo(sets, email, id)
			}
			continue
		}
		if unionID := strings.TrimSpace(user.UnionID); unionID != "" {
			for _, email := range emails {
				addTo(unionSets, email, unionID)
			}
		}
	}
	for email, unionIDs := range unionSets {
		for unionID := range unionIDs {
			id, resolveErr := s.loginClient.GetUserIDByUnionID(ctx, s.config, appToken, unionID)
			if resolveErr != nil {
				return nil, fmt.Errorf("resolve DingTalk unionid %q: %w", unionID, resolveErr)
			}
			addTo(sets, email, strings.TrimSpace(id))
		}
	}
	index := make(map[string][]string, len(sets))
	for email, ids := range sets {
		out := make([]string, 0, len(ids))
		for id := range ids {
			out = append(out, id)
		}
		sort.Strings(out)
		index[email] = out
	}
	return index, nil
}

func (s *surveyDingTalkSender) walkDepartments(ctx context.Context, appToken string) ([]int64, error) {
	visited := map[int64]bool{1: true}
	all := []int64{1}
	frontier := []int64{1}
	for len(frontier) > 0 {
		var mu sync.Mutex
		var next []int64
		var firstErr error
		sem := make(chan struct{}, surveyDirectoryWorkers)
		var wg sync.WaitGroup
		for _, deptID := range frontier {
			wg.Add(1)
			go func(deptID int64) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				var children []struct {
					DeptID int64 `json:"dept_id"`
				}
				if callErr := s.callOAPI(ctx, appToken, "/topapi/v2/department/listsub", map[string]any{
					"dept_id": deptID,
				}, &children); callErr != nil {
					mu.Lock()
					if firstErr == nil {
						firstErr = callErr
					}
					mu.Unlock()
					return
				}
				mu.Lock()
				for _, child := range children {
					if child.DeptID == 0 || visited[child.DeptID] {
						continue
					}
					visited[child.DeptID] = true
					next = append(next, child.DeptID)
					all = append(all, child.DeptID)
				}
				mu.Unlock()
			}(deptID)
		}
		wg.Wait()
		if firstErr != nil {
			return nil, firstErr
		}
		if len(all) >= surveyDirectoryMaxDepts {
			break
		}
		frontier = next
	}
	return all, nil
}

func (s *surveyDingTalkSender) callOAPI(ctx context.Context, accessToken, path string, payload, out any) error {
	base := strings.TrimRight(strings.TrimSpace(s.config.OAPIBase), "/")
	if base == "" {
		base = "https://oapi.dingtalk.com"
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("encode DingTalk %s request: %w", path, err)
	}
	endpoint := base + path + "?access_token=" + url.QueryEscape(accessToken)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if err := s.mailLookupLimiter.wait(ctx); err != nil {
		return err
	}
	client := s.httpClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("DingTalk %s request: %w", path, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return fmt.Errorf("read DingTalk %s response: %w", path, err)
	}
	var envelope struct {
		ErrCode int             `json:"errcode"`
		ErrMsg  string          `json:"errmsg"`
		Result  json.RawMessage `json:"result"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return fmt.Errorf("DingTalk %s: http %d: %w", path, resp.StatusCode, err)
	}
	if resp.StatusCode != http.StatusOK || envelope.ErrCode != 0 {
		return fmt.Errorf("DingTalk %s: http %d errcode=%d errmsg=%q", path, resp.StatusCode, envelope.ErrCode, envelope.ErrMsg)
	}
	if out != nil && len(envelope.Result) > 0 && string(envelope.Result) != "null" {
		if err := json.Unmarshal(envelope.Result, out); err != nil {
			return fmt.Errorf("decode DingTalk %s result: %w", path, err)
		}
	}
	return nil
}

func (s *surveyDingTalkSender) apiBase() string {
	if base := strings.TrimRight(strings.TrimSpace(s.config.APIBase), "/"); base != "" {
		return base
	}
	return "https://api.dingtalk.com"
}

func (s *surveyDingTalkSender) invalidateAppToken() {
	s.mu.Lock()
	s.appAccessToken = ""
	s.appTokenExpires = time.Time{}
	s.mu.Unlock()
}

func (s *surveyDingTalkSender) send(ctx context.Context, userID string, card surveyDingTalkCard) error {
	if !s.configured() {
		return errSurveyDingTalkNotConfigured
	}
	if strings.TrimSpace(s.robotCode) == "" {
		return fmt.Errorf("%w: %s is empty", errSurveyDingTalkNotConfigured, envSurveyDingTalkRobotCode)
	}
	if strings.TrimSpace(userID) == "" {
		return fmt.Errorf("%w: DingTalk userid is empty", errSurveyDingTalkRecipient)
	}
	outTrackID, err := randomSurveyCardTrackID()
	if err != nil {
		return err
	}
	messages, err := buildSurveyA2UIMessages(outTrackID, card)
	if err != nil {
		return err
	}
	payload, err := json.Marshal(map[string]any{
		"outTrackId":              outTrackID,
		"protocolVersion":         "1.0",
		"aicardVersion":           "V0.8",
		"openSpaceId":             "dtv1.card//IM_ROBOT." + userID,
		"userIdType":              1,
		"imRobotOpenSpaceModel":   map[string]any{"supportForward": true},
		"imRobotOpenDeliverModel": map[string]any{"spaceType": "IM_ROBOT", "robotCode": s.robotCode},
		"a2uiMessages":            messages,
		"summary":                 card.Title,
		"flowStatus":              "FINISH",
	})
	if err != nil {
		return fmt.Errorf("marshal survey message: %w", err)
	}
	endpoint := s.apiBase() + "/v1.0/card/ai/instances/createAndDeliver"
	client := s.httpClient
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		token, tokenErr := s.appToken(ctx)
		if tokenErr != nil {
			return tokenErr
		}
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if reqErr != nil {
			return reqErr
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-acs-dingtalk-access-token", token)
		resp, doErr := client.Do(req)
		if doErr != nil {
			return fmt.Errorf("DingTalk robot send: %w", doErr)
		}
		raw, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()
		if readErr != nil {
			return fmt.Errorf("read DingTalk robot send response: %w", readErr)
		}
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			s.invalidateAppToken()
			lastErr = errors.New("DingTalk robot send: http 401")
			continue
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			var apiErr struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			}
			_ = json.Unmarshal(raw, &apiErr)
			return fmt.Errorf("DingTalk robot send: http %d code=%q message=%q", resp.StatusCode, apiErr.Code, apiErr.Message)
		}
		var result struct {
			Success bool   `json:"success"`
			Code    string `json:"code"`
			Message string `json:"message"`
			Result  struct {
				DeliverResults []struct {
					Success  bool   `json:"success"`
					ErrorMsg string `json:"errorMsg"`
				} `json:"deliverResults"`
			} `json:"result"`
		}
		if err := json.Unmarshal(raw, &result); err != nil {
			return fmt.Errorf("decode DingTalk robot send response: %w", err)
		}
		if !result.Success {
			return fmt.Errorf("DingTalk robot send: code=%q message=%q", result.Code, result.Message)
		}
		if len(result.Result.DeliverResults) == 0 {
			return errors.New("DingTalk robot send: missing deliverResults")
		}
		for _, delivered := range result.Result.DeliverResults {
			if !delivered.Success {
				return fmt.Errorf("DingTalk robot send: deliver failed: %s", delivered.ErrorMsg)
			}
		}
		return nil
	}
	return lastErr
}

func randomSurveyCardTrackID() (string, error) {
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("generate survey card track id: %w", err)
	}
	return "survey_" + hex.EncodeToString(raw), nil
}

type surveyFollowupService struct {
	pool            *pgxpool.Pool
	now             func() time.Time
	dingtalk        *surveyDingTalkSender
	once            sync.Once
	onTicketUpdated func(ticketID string, changed []string)
}

type surveyFollowup struct {
	ID               pgtype.UUID
	TicketID         pgtype.UUID
	TransitionID     string
	ReporterMemberID pgtype.UUID
	ReporterEmail    string
	DueAt            time.Time
	Status           string
	Attempts         int
	TokenExpiresAt   time.Time
}

func newSurveyFollowupService(pool *pgxpool.Pool, now func() time.Time) *surveyFollowupService {
	if now == nil {
		now = time.Now
	}
	return &surveyFollowupService{pool: pool, now: now, dingtalk: newSurveyDingTalkSender(now)}
}

// start keeps the follow-up lifecycle inside the tickets module. The first
// poll only records existing state so old launched tickets are not backfilled.
func (s *surveyFollowupService) start() {
	if s == nil || s.pool == nil {
		return
	}
	s.once.Do(func() {
		go func() {
			_, _ = s.pool.Exec(context.Background(), `UPDATE tk.survey_followups SET status='failed', next_attempt_at=now(), error_message='delivery worker restarted while sending', updated_at=now() WHERE status='sending'`)
			s.poll(context.Background())
			s.deliver(context.Background())
			poll := time.NewTicker(surveyPollInterval)
			delivery := time.NewTicker(surveyDeliveryInterval)
			defer poll.Stop()
			defer delivery.Stop()
			for {
				select {
				case <-poll.C:
					s.poll(context.Background())
				case <-delivery.C:
					s.deliver(context.Background())
				}
			}
		}()
	})
}

func (s *surveyFollowupService) observeTransition(ctx context.Context, ticketID, from, to, reporterID, reporterEmail, updatedAt string) error {
	transitionAt, err := time.Parse(time.RFC3339, updatedAt)
	if err != nil {
		transitionAt = s.now().UTC()
	}
	if from == surveyLaunchedStatus && to != surveyLaunchedStatus {
		_, err := s.pool.Exec(ctx, `UPDATE tk.survey_followups SET status='cancelled', error_message='ticket left launched before delivery', updated_at=now() WHERE ticket_id=$1::uuid AND status IN ('pending','failed','sending')`, ticketID)
		return err
	}
	if to != surveyLaunchedStatus || from == surveyLaunchedStatus || strings.TrimSpace(reporterID) == "" {
		return nil
	}
	transitionID := ticketID + ":" + transitionAt.UTC().Format(time.RFC3339Nano)
	var activityID string
	if err := s.pool.QueryRow(ctx, `SELECT id::text FROM tk.ticket_activity WHERE ticket_id=$1::uuid AND action='status_changed' AND payload->>'to'='launched' ORDER BY created_at DESC LIMIT 1`, ticketID).Scan(&activityID); err == nil && activityID != "" {
		transitionID = activityID
	}
	due := transitionAt.UTC().Add(surveyDueDelay)
	_, err = s.pool.Exec(ctx, `INSERT INTO tk.survey_followups(ticket_id,transition_id,reporter_member_id,reporter_email,template_version,due_at,status,next_attempt_at,token_expires_at) VALUES($1::uuid,$2,$3::uuid,$4,$5,$6,'pending',$6,$7) ON CONFLICT(ticket_id,transition_id) DO NOTHING`,
		ticketID, transitionID, reporterID, reporterEmail, surveyTemplateVersion, due, due.Add(surveyTokenTTL))
	return err
}

func (s *surveyFollowupService) poll(ctx context.Context) {
	rows, err := s.pool.Query(ctx, `SELECT id::text,status,reporter_member_id::text,COALESCE(reporter_email,''),to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM tk.ticket ORDER BY updated_at ASC`)
	if err != nil {
		slog.Warn("survey ticket poll failed", "error", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id, status, reporter, email, updated string
		if err := rows.Scan(&id, &status, &reporter, &email, &updated); err != nil {
			continue
		}
		var oldStatus string
		err := s.pool.QueryRow(ctx, `SELECT status FROM tk.survey_ticket_states WHERE ticket_id=$1::uuid`, id).Scan(&oldStatus)
		if errors.Is(err, pgx.ErrNoRows) {
			_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_ticket_states(ticket_id,status,updated_at) VALUES($1::uuid,$2,$3::timestamptz) ON CONFLICT DO NOTHING`, id, status, updated)
			continue
		}
		if err != nil {
			continue
		}
		if oldStatus != status {
			if err := s.observeTransition(ctx, id, oldStatus, status, reporter, email, updated); err != nil {
				slog.Warn("survey transition handling failed", "ticket_id", id, "error", err)
			}
		}
		_, _ = s.pool.Exec(ctx, `UPDATE tk.survey_ticket_states SET status=$2,updated_at=$3::timestamptz,observed_at=now() WHERE ticket_id=$1::uuid`, id, status, updated)
	}
}

func surveyRetryDelay(attempt int) time.Duration {
	switch attempt {
	case 1:
		return time.Minute
	case 2:
		return 5 * time.Minute
	case 3:
		return 30 * time.Minute
	default:
		return 2 * time.Hour
	}
}

type surveyDingTalkCard struct {
	Title         string
	TicketNumber  string
	TicketTitle   string
	OwnerName     string
	LaunchedAt    string
	Deadline      string
	SurveyURL     string
	ReporterName  string
	ReporterEmail string
}

func (s *surveyFollowupService) surveyDingTalkCard(ctx context.Context, f surveyFollowup, token string) surveyDingTalkCard {
	var ticketNumber, ticketTitle, ownerName, launchedAt, reporterName string
	if err := s.pool.QueryRow(ctx, `
		SELECT t.ticket_number, t.title,
		       COALESCE(
		           NULLIF(t.assignee_name, ''),
		           (
		               SELECT COALESCE(NULLIF(u.name, ''), u.email, '')
		               FROM tk.ticket_member m
		               JOIN public."user" u ON u.id = m.user_id
		               WHERE m.id = t.assignee_member_id
		           ),
		           ''
		       ),
		       COALESCE(to_char(t.actual_launched_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), ''),
		       COALESCE(NULLIF(t.reporter_name, ''), '')
		FROM tk.ticket t WHERE t.id = $1`, f.TicketID).Scan(&ticketNumber, &ticketTitle, &ownerName, &launchedAt, &reporterName); err != nil {
		slog.Warn("survey ticket details lookup failed", "ticket_id", util.UUIDToString(f.TicketID), "error", err)
	}
	title := "上线回访问卷待填写"
	if v := strings.TrimSpace(ticketNumber); v != "" {
		title = v + " 上线回访问卷待填写"
	}
	deadline := ""
	if !f.TokenExpiresAt.IsZero() {
		deadline = f.TokenExpiresAt.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02")
	}
	return surveyDingTalkCard{
		Title:         title,
		TicketNumber:  ticketNumber,
		TicketTitle:   ticketTitle,
		OwnerName:     ownerName,
		LaunchedAt:    launchedAt,
		Deadline:      deadline,
		SurveyURL:     surveyPublicURL(token),
		ReporterName:  reporterName,
		ReporterEmail: f.ReporterEmail,
	}
}

// surveyDingTalkLinkURL wraps the survey link in DingTalk's in-app link
// protocol so a card link opens inside DingTalk instead of an external
// browser. pc_slide keeps the page in a side panel on desktop clients.
func surveyDingTalkLinkURL(surveyURL string) string {
	if strings.HasPrefix(surveyURL, "http://") || strings.HasPrefix(surveyURL, "https://") {
		return "dingtalk://dingtalkclient/page/link?url=" + url.QueryEscape(surveyURL) + "&pc_slide=true"
	}
	return surveyURL
}

func surveyPublicURL(token string) string {
	path := "/tickets/surveys/" + token
	for _, key := range []string{envSurveyDingTalkBaseURL, "MULTICA_APP_URL", "FRONTEND_ORIGIN", "MULTICA_PUBLIC_URL"} {
		if base := strings.TrimRight(strings.TrimSpace(os.Getenv(key)), "/"); base != "" {
			return base + path
		}
	}
	return path
}

func surveyCardValue(value string) string {
	if v := strings.TrimSpace(value); v != "" {
		return v
	}
	return "—"
}

func buildSurveyA2UIMessages(surfaceID string, card surveyDingTalkCard) ([]string, error) {
	ticketNumber := surveyCardValue(card.TicketNumber)
	ticketTitle := surveyCardValue(card.TicketTitle)
	ownerName := surveyCardValue(card.OwnerName)
	launchedAt := surveyCardValue(card.LaunchedAt)
	deadline := surveyCardValue(card.Deadline)
	linkURL := surveyDingTalkLinkURL(card.SurveyURL)
	components := []map[string]any{
		{"id": "root", "component": "Column", "children": []any{"header", "grid", "titleBlock", "note", "linkBox"}, "gap": 12},
		{"id": "header", "component": "CardHeader", "title": "上线回访问卷待填写", "theme": "blue", "trailing": "statusTag"},
		{"id": "statusTag", "component": "Tag", "text": "待填写", "theme": "blue"},
		{"id": "grid", "component": "GridLayout", "columns": 2, "columnGap": 8, "rowGap": 8, "children": []any{"tileOwner", "tileLaunched", "tileDeadline", "tileNumber"}},
		{"id": "tileOwner", "component": "Column", "children": []any{"ownerLabel", "ownerValue"}, "backgroundColor": "#F2F6FC", "cornerRadius": 8, "padding": 10, "gap": 4},
		{"id": "ownerLabel", "component": "Text", "text": "负责 ITBP", "variant": "caption", "colorToken": "common_level2_base_color"},
		{"id": "ownerValue", "component": "Text", "text": ownerName, "bold": true, "colorToken": "theme_primary1_color", "maxLine": 2},
		{"id": "tileLaunched", "component": "Column", "children": []any{"launchedLabel", "launchedValue"}, "backgroundColor": "#F2F6FC", "cornerRadius": 8, "padding": 10, "gap": 4},
		{"id": "launchedLabel", "component": "Text", "text": "上线时间", "variant": "caption", "colorToken": "common_level2_base_color"},
		{"id": "launchedValue", "component": "Text", "text": launchedAt, "bold": true, "colorToken": "theme_primary1_color"},
		{"id": "tileDeadline", "component": "Column", "children": []any{"deadlineLabel", "deadlineValue"}, "backgroundColor": "#F2F6FC", "cornerRadius": 8, "padding": 10, "gap": 4},
		{"id": "deadlineLabel", "component": "Text", "text": "问卷截止", "variant": "caption", "colorToken": "common_level2_base_color"},
		{"id": "deadlineValue", "component": "Text", "text": deadline, "bold": true, "colorToken": "theme_primary1_color"},
		{"id": "tileNumber", "component": "Column", "children": []any{"numberLabel", "numberValue"}, "backgroundColor": "#F2F6FC", "cornerRadius": 8, "padding": 10, "gap": 4},
		{"id": "numberLabel", "component": "Text", "text": "需求编号", "variant": "caption", "colorToken": "common_level2_base_color"},
		{"id": "numberValue", "component": "Text", "text": ticketNumber, "bold": true, "colorToken": "theme_primary1_color"},
		{"id": "titleBlock", "component": "Column", "children": []any{"titleLabel", "titleValue"}, "gap": 4},
		{"id": "titleLabel", "component": "Text", "text": "需求标题", "variant": "caption", "colorToken": "common_level2_base_color"},
		{"id": "titleValue", "component": "Text", "text": ticketTitle, "maxLine": 3},
		{"id": "note", "component": "Markdown", "content": "请点击下方链接填写问卷，感谢你的反馈。", "fallbackMarkdown": "请点击下方链接填写问卷，感谢你的反馈。"},
		{"id": "linkBox", "component": "Column", "children": []any{"linkText"}, "backgroundColorToken": "extended_blue0_color", "cornerRadius": 8, "padding": 12, "align": "center"},
		{"id": "linkText", "component": "Markdown", "content": "**[立即填写问卷 →](" + linkURL + ")**", "fallbackMarkdown": "立即填写问卷"},
	}
	messages := []map[string]any{
		{"version": "v1.0", "createSurface": map[string]any{"surfaceId": surfaceID, "catalogId": "https://dingtalk.com/card/a2ui/catalogs/public/catalog.json"}},
		{"version": "v1.0", "updateDataModel": map[string]any{"surfaceId": surfaceID, "path": "/", "value": map[string]any{}}},
		{"version": "v1.0", "updateComponents": map[string]any{"surfaceId": surfaceID, "components": components}},
	}
	out := make([]string, 0, len(messages))
	for _, message := range messages {
		raw, err := json.Marshal(message)
		if err != nil {
			return nil, fmt.Errorf("marshal survey card message: %w", err)
		}
		out = append(out, string(raw))
	}
	return out, nil
}

func (s *surveyFollowupService) deliver(ctx context.Context) {
	f, token, ok, err := s.claimDue(ctx)
	if err != nil {
		slog.Warn("survey delivery claim failed", "error", err)
		return
	}
	if !ok {
		return
	}
	// Delivery is stored in the ticket module itself (tk.survey_followups),
	// so the ticket sidebar can list it without writing to the workspace
	// issues inbox.
	_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'ticket',$2,'sent','')`, f.ID, f.Attempts)
	card := s.surveyDingTalkCard(ctx, f, token)
	dingTalkUserID, resolveErr := s.resolveDingTalkRecipient(ctx, f)
	var dingTalkErr error
	if resolveErr != nil {
		dingTalkErr = resolveErr
	} else {
		// The DingTalk client refreshes an expired app token once. A second
		// immediate attempt covers transient transport failures while keeping the
		// inbox delivery as the primary, independently audited channel.
		for attempt := 0; attempt < 2; attempt++ {
			dingTalkErr = s.dingtalk.send(ctx, dingTalkUserID, card)
			if dingTalkErr == nil {
				break
			}
			if attempt == 0 {
				time.Sleep(100 * time.Millisecond)
			}
		}
	}
	errorMessage := ""
	dingTalkStatus := "sent"
	dingTalkError := ""
	switch {
	case errors.Is(dingTalkErr, errSurveyDingTalkNotConfigured), errors.Is(dingTalkErr, errSurveyDingTalkRecipient):
		dingTalkStatus = "skipped"
		dingTalkError = dingTalkErr.Error()
		_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'dingtalk',$2,'skipped',$3)`, f.ID, f.Attempts, dingTalkErr.Error())
	case dingTalkErr != nil:
		dingTalkStatus = "failed"
		dingTalkError = dingTalkErr.Error()
		errorMessage = "dingtalk: " + dingTalkErr.Error()
		_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'dingtalk',$2,'failed',$3)`, f.ID, f.Attempts, dingTalkErr.Error())
		slog.Warn("survey DingTalk delivery failed after inbox delivery", "followup_id", util.UUIDToString(f.ID), "error", dingTalkErr)
	default:
		_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'dingtalk',$2,'sent','')`, f.ID, f.Attempts)
	}
	tag, err := s.pool.Exec(ctx, `UPDATE tk.survey_followups SET status='sent',sent_at=now(),error_message=$2,updated_at=now() WHERE id=$1 AND status='sending'`, f.ID, errorMessage)
	if err == nil && tag.RowsAffected() > 0 {
		ticketID := util.UUIDToString(f.TicketID)
		payloadMap := map[string]any{
			"followup_id":     util.UUIDToString(f.ID),
			"status":          "sent",
			"dingtalk_status": dingTalkStatus,
		}
		if name := strings.TrimSpace(card.ReporterName); name != "" {
			payloadMap["reporter_name"] = name
		}
		if email := strings.TrimSpace(card.ReporterEmail); email != "" {
			payloadMap["reporter_email"] = email
		}
		if dingTalkError != "" {
			payloadMap["dingtalk_error"] = dingTalkError
		}
		payload, _ := json.Marshal(payloadMap)
		if _, err := s.pool.Exec(ctx, `INSERT INTO tk.ticket_activity
			(ticket_id, actor_type, actor_user_id, actor_member_id, actor_name, action, payload)
			VALUES ($1::uuid, 'system', NULL, NULL, 'Multica', 'survey_sent', $2::jsonb)`,
			ticketID, string(payload)); err != nil {
			slog.Warn("survey sent activity insert failed", "ticket_id", ticketID, "error", err)
		}
		if s.onTicketUpdated != nil {
			s.onTicketUpdated(ticketID, []string{"survey", "survey_sent"})
		}
	}
}

// resolveDingTalkRecipient first uses the durable channel binding captured by
// the DingTalk integration. If no binding exists, it performs an exact email
// lookup in the login app's enterprise directory and requires a single userid.
// The authenticated operator is never considered a fallback recipient.
func (s *surveyFollowupService) resolveDingTalkRecipient(ctx context.Context, f surveyFollowup) (string, error) {
	if s == nil || s.dingtalk == nil {
		return "", errSurveyDingTalkNotConfigured
	}
	var userID, email string
	if err := s.pool.QueryRow(ctx, `
		SELECT tm.user_id::text, COALESCE(NULLIF($2, ''), u.email, '')
		FROM tk.ticket_member tm
		JOIN public."user" u ON u.id = tm.user_id
		WHERE tm.id = $1::uuid`, f.ReporterMemberID, strings.TrimSpace(f.ReporterEmail)).Scan(&userID, &email); err != nil {
		return "", fmt.Errorf("%w: reporter member lookup failed: %v", errSurveyDingTalkRecipient, err)
	}
	var mappedID string
	if err := s.pool.QueryRow(ctx, `
		SELECT b.channel_user_id
		FROM channel_user_binding b
		WHERE b.channel_type = 'dingtalk' AND b.multica_user_id = $1::uuid
		ORDER BY b.bound_at DESC
		LIMIT 1`, userID).Scan(&mappedID); err == nil && strings.TrimSpace(mappedID) != "" {
		return strings.TrimSpace(mappedID), nil
	} else if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", fmt.Errorf("%w: DingTalk binding lookup failed: %v", errSurveyDingTalkRecipient, err)
	}
	if strings.TrimSpace(email) == "" {
		return "", fmt.Errorf("%w: reporter has no email and no DingTalk binding", errSurveyDingTalkRecipient)
	}
	return s.dingtalk.resolveByEmail(ctx, email)
}

func (s *surveyFollowupService) claimDue(ctx context.Context) (surveyFollowup, string, bool, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return surveyFollowup{}, "", false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var f surveyFollowup
	err = tx.QueryRow(ctx, `SELECT id,ticket_id,transition_id,reporter_member_id,reporter_email,due_at,status,attempts,token_expires_at FROM tk.survey_followups WHERE status IN ('pending','failed') AND next_attempt_at <= now() ORDER BY next_attempt_at ASC FOR UPDATE SKIP LOCKED LIMIT 1`).Scan(
		&f.ID, &f.TicketID, &f.TransitionID, &f.ReporterMemberID, &f.ReporterEmail, &f.DueAt, &f.Status, &f.Attempts, &f.TokenExpiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return surveyFollowup{}, "", false, nil
	}
	if err != nil {
		return surveyFollowup{}, "", false, err
	}
	token, err := randomSurveyToken()
	if err != nil {
		return surveyFollowup{}, "", false, err
	}
	f.Attempts++
	hash := surveyTokenHash(token)
	if _, err := tx.Exec(ctx, `UPDATE tk.survey_followups SET status='sending',attempts=$2,token_hash=$3,token=$4,updated_at=now() WHERE id=$1`, f.ID, f.Attempts, hash, token); err != nil {
		return surveyFollowup{}, "", false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return surveyFollowup{}, "", false, err
	}
	return f, token, true, nil
}

func randomSurveyToken() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func surveyTokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (s *surveyFollowupService) findByToken(ctx context.Context, token string, out *surveyFollowup) error {
	hash := surveyTokenHash(token)
	return s.pool.QueryRow(ctx, `SELECT id,ticket_id,transition_id,reporter_member_id,reporter_email,due_at,status,attempts,token_expires_at FROM tk.survey_followups WHERE token_hash=$1 AND token_expires_at>now() AND status<>'cancelled'`, hash).Scan(
		&out.ID, &out.TicketID, &out.TransitionID, &out.ReporterMemberID, &out.ReporterEmail, &out.DueAt, &out.Status, &out.Attempts, &out.TokenExpiresAt)
}

func (h *Handler) handleSurvey(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	var f surveyFollowup
	if err := h.svc.survey.findByToken(r.Context(), token, &f); errors.Is(err, pgx.ErrNoRows) {
		http.Error(w, "survey link expired or invalid", http.StatusNotFound)
		return
	} else if err != nil {
		http.Error(w, "survey unavailable", http.StatusInternalServerError)
		return
	}
	var ticketNumber, ticketTitle, tbpName, tbpAvatarURL, launchedAt string
	if err := h.svc.pool.QueryRow(r.Context(), `
		SELECT t.ticket_number, t.title,
		       COALESCE(
		           NULLIF(t.assignee_name, ''),
		           (
		               SELECT COALESCE(NULLIF(u.name, ''), u.email, '')
		               FROM tk.ticket_member m
		               JOIN public."user" u ON u.id = m.user_id
		               WHERE m.id = t.assignee_member_id
		           ),
		           ''
		       ),
		       COALESCE(
		           (
		               SELECT COALESCE(u.avatar_url, '')
		               FROM tk.ticket_member m
		               JOIN public."user" u ON u.id = m.user_id
		               WHERE m.id = t.assignee_member_id
		           ),
		           (SELECT COALESCE(a.avatar_url, '') FROM agent a WHERE a.id = t.assignee_agent_id),
		           ''
		       ),
		       COALESCE(to_char(t.actual_launched_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), '')
		FROM tk.ticket t WHERE t.id = $1`, f.TicketID).Scan(&ticketNumber, &ticketTitle, &tbpName, &tbpAvatarURL, &launchedAt); err != nil {
		http.Error(w, "survey unavailable", http.StatusInternalServerError)
		return
	}
	status, completedAt, err := h.svc.survey.responseStatus(r.Context(), f.ID)
	if err != nil {
		http.Error(w, "survey unavailable", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"followup_id":      util.UUIDToString(f.ID),
		"ticket_id":        util.UUIDToString(f.TicketID),
		"ticket_number":    ticketNumber,
		"ticket_title":     ticketTitle,
		"tbp_name":         tbpName,
		"tbp_avatar_url":   tbpAvatarURL,
		"launched_at":      launchedAt,
		"template_version": surveyTemplateVersion,
		"expires_at":       f.TokenExpiresAt,
		"status":           status,
		"completed_at":     completedAt,
	})
}

func (h *Handler) handleSurveyResponse(w http.ResponseWriter, r *http.Request) {
	token := chi.URLParam(r, "token")
	var f surveyFollowup
	if err := h.svc.survey.findByToken(r.Context(), token, &f); errors.Is(err, pgx.ErrNoRows) {
		http.Error(w, "survey link expired or invalid", http.StatusNotFound)
		return
	} else if err != nil {
		http.Error(w, "survey unavailable", http.StatusInternalServerError)
		return
	}
	var answers map[string]any
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&answers); err != nil {
		http.Error(w, "invalid JSON", http.StatusBadRequest)
		return
	}
	// Fixed context fields are derived from the token's ticket and are never
	// accepted from the browser, even if a caller sends forged keys.
	for _, key := range []string{"01", "02", "03", "q01", "q02", "q03", "ticket_number", "ticket_title", "tbp_name"} {
		delete(answers, key)
	}
	raw, _ := json.Marshal(answers)
	tx, err := h.svc.pool.Begin(r.Context())
	if err != nil {
		http.Error(w, "save response failed", http.StatusInternalServerError)
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	var lockedID pgtype.UUID
	if err := tx.QueryRow(r.Context(), `SELECT id FROM tk.survey_followups WHERE id=$1 FOR UPDATE`, f.ID).Scan(&lockedID); err != nil {
		http.Error(w, "survey unavailable", http.StatusInternalServerError)
		return
	}
	var completedAt time.Time
	inserted := false
	err = tx.QueryRow(r.Context(), `SELECT submitted_at FROM tk.survey_responses WHERE followup_id=$1 ORDER BY submitted_at ASC LIMIT 1`, f.ID).Scan(&completedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		if _, err = tx.Exec(r.Context(), `INSERT INTO tk.survey_responses(followup_id,answers,respondent_ip) VALUES($1,$2::jsonb,$3)`, f.ID, raw, r.RemoteAddr); err != nil {
			http.Error(w, "save response failed", http.StatusInternalServerError)
			return
		}
		completedAt = h.svc.survey.now().UTC()
		inserted = true
	} else if err != nil {
		http.Error(w, "save response failed", http.StatusInternalServerError)
		return
	}
	if inserted {
		ticketID := util.UUIDToString(f.TicketID)
		actorMemberID := util.UUIDToString(f.ReporterMemberID)
		actorUserID := ""
		actorName := strings.TrimSpace(f.ReporterEmail)
		if actorMemberID != "" {
			var uid, name string
			if lookupErr := tx.QueryRow(r.Context(), `
				SELECT tm.user_id::text, COALESCE(NULLIF(u.name, ''), NULLIF($2, ''), '')
				FROM tk.ticket_member tm
				LEFT JOIN public."user" u ON u.id = tm.user_id
				WHERE tm.id = $1::uuid`, actorMemberID, f.ReporterEmail).Scan(&uid, &name); lookupErr == nil {
				actorUserID = uid
				if name != "" {
					actorName = name
				}
			}
		}
		if actorName == "" {
			actorName = "成员"
		}
		payload, _ := json.Marshal(map[string]any{
			"followup_id": util.UUIDToString(f.ID),
			"response_at": completedAt.UTC().Format(time.RFC3339),
		})
		if _, err = tx.Exec(r.Context(), `INSERT INTO tk.ticket_activity
			(ticket_id, actor_type, actor_user_id, actor_member_id, actor_name, action, payload)
			VALUES ($1::uuid, 'member', NULLIF($2, '')::uuid, NULLIF($3, '')::uuid, $4, 'survey_submitted', $5::jsonb)`,
			ticketID, actorUserID, actorMemberID, actorName, string(payload)); err != nil {
			http.Error(w, "save response failed", http.StatusInternalServerError)
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		http.Error(w, "save response failed", http.StatusInternalServerError)
		return
	}
	if inserted {
		h.svc.publishTicketUpdated(util.UUIDToString(f.TicketID), []string{"survey", "survey_submitted"})
	}
	writeJSON(w, http.StatusCreated, map[string]any{"status": "completed", "completed_at": completedAt})
}

func (s *Service) ListSurveys(ctx context.Context, p Principal) ([]TicketSurvey, error) {
	if err := s.require(ctx, p, PermViewAllTickets, ""); err != nil {
		return nil, err
	}
	return s.store.ListMemberSurveys(ctx, p.Member.ID)
}

func (s *Store) ListMemberSurveys(ctx context.Context, memberID string) ([]TicketSurvey, error) {
	var out []TicketSurvey
	err := s.listJSON(ctx, &out, `SELECT row_to_json(t) FROM (
		SELECT f.id::text AS id,
		       f.token,
		       COALESCE(NULLIF(t.ticket_number, ''), '需求') || ' 回访' AS title,
		       f.ticket_id::text AS ticket_id,
		       t.ticket_number,
		       t.title AS ticket_title,
		       COALESCE(to_char(COALESCE(f.sent_at, f.created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS created_at,
		       (r.submitted_at IS NOT NULL) AS completed,
		       COALESCE(to_char(r.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS completed_at,
		       COALESCE(to_char(f.token_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS expires_at
		FROM tk.survey_followups f
		JOIN tk.ticket t ON t.id = f.ticket_id
		LEFT JOIN LATERAL (
			SELECT submitted_at FROM tk.survey_responses
			WHERE followup_id = f.id
			ORDER BY submitted_at ASC
			LIMIT 1
		) r ON true
		WHERE f.reporter_member_id = $1::uuid
		  AND f.status = 'sent'
		  AND f.token <> ''
		  AND f.token_expires_at > now()
		  AND r.submitted_at IS NULL
		ORDER BY COALESCE(f.sent_at, f.created_at) DESC, f.id DESC
	) t`, memberID)
	if err != nil {
		return nil, err
	}
	if out == nil {
		out = []TicketSurvey{}
	}
	return out, nil
}

// ListSurveyRecords returns all sent surveys with their ticket context and
// submitted answers for the survey information page.
func (s *Service) ListSurveyRecords(ctx context.Context, p Principal) ([]TicketSurveyRecord, error) {
	if err := s.require(ctx, p, PermViewAllTickets, ""); err != nil {
		return nil, err
	}
	return s.store.ListSurveyRecords(ctx)
}

const surveyRecordSelectSQL = `SELECT row_to_json(t) FROM (
		SELECT f.id::text AS id,
		       f.ticket_id::text AS ticket_id,
		       t.ticket_number,
		       t.title AS ticket_title,
		       COALESCE(t.project_id::text, '') AS project_id,
		       COALESCE(p.title, '') AS project_name,
		       COALESCE(
		           NULLIF(t.assignee_name, ''),
		           (
		               SELECT COALESCE(NULLIF(u.name, ''), u.email, '')
		               FROM tk.ticket_member m
		               JOIN public."user" u ON u.id = m.user_id
		               WHERE m.id = t.assignee_member_id
		           ),
		           ''
		       ) AS owner_name,
		       COALESCE(
		           NULLIF(t.reporter_name, ''),
		           (
		               SELECT COALESCE(NULLIF(u.name, ''), u.email, '')
		               FROM tk.ticket_member m
		               JOIN public."user" u ON u.id = m.user_id
		               WHERE m.id = t.reporter_member_id
		           ),
		           ''
		       ) AS submitter_name,
		       CASE
		           WHEN f.archived_at IS NOT NULL THEN 'archived'
		           WHEN r.submitted_at IS NOT NULL THEN 'collected'
		           WHEN f.token_expires_at <= now() THEN 'archived'
		           ELSE 'collecting'
		       END AS status,
		       COALESCE(to_char(COALESCE(f.sent_at, f.created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS created_at,
		       (r.submitted_at IS NOT NULL) AS completed,
		       COALESCE(to_char(r.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '') AS completed_at,
		       COALESCE(r.answers->>'q04_resolution', '') AS q04_resolution,
		       COALESCE(r.answers->>'q05_value', '') AS q05_value,
		       COALESCE(r.answers->>'q06_value_detail', '') AS q06_value_detail,
		       COALESCE(
		           CASE
		               WHEN (r.answers->>'q07_experience') ~ '^[0-9]{1,2}$'
		               THEN (r.answers->>'q07_experience')::int
		               ELSE 0
		           END,
		           0
		       ) AS q07_experience,
		       COALESCE(r.answers->>'q08_optimization', '') AS q08_optimization,
		       COALESCE(r.answers->>'q09_suggestion', '') AS q09_suggestion
		FROM tk.survey_followups f
		JOIN tk.ticket t ON t.id = f.ticket_id
		LEFT JOIN public.project p ON p.id = t.project_id
		LEFT JOIN LATERAL (
			SELECT submitted_at, answers FROM tk.survey_responses
			WHERE followup_id = f.id
			ORDER BY submitted_at ASC
			LIMIT 1
		) r ON true`

func (s *Store) ListSurveyRecords(ctx context.Context) ([]TicketSurveyRecord, error) {
	var out []TicketSurveyRecord
	err := s.listJSON(ctx, &out, surveyRecordSelectSQL+`
		WHERE f.status = 'sent'
		ORDER BY COALESCE(f.sent_at, f.created_at) DESC, f.id DESC
	) t`)
	if err != nil {
		return nil, err
	}
	if out == nil {
		out = []TicketSurveyRecord{}
	}
	return out, nil
}

func (s *Store) GetSurveyRecordByTicket(ctx context.Context, ticketID string) (*TicketSurveyRecord, error) {
	var out TicketSurveyRecord
	err := s.rowJSON(ctx, &out, surveyRecordSelectSQL+`
		WHERE f.ticket_id = $1::uuid AND f.status = 'sent'
		ORDER BY COALESCE(f.sent_at, f.created_at) DESC, f.id DESC
		LIMIT 1
	) t`, ticketID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &out, nil
}

func (s *Service) GetTicketSurveyRecord(ctx context.Context, p Principal, ref string) (*TicketSurveyRecord, error) {
	t, err := s.GetTicket(ctx, p, ref)
	if err != nil {
		return nil, err
	}
	return s.store.GetSurveyRecordByTicket(ctx, t.ID)
}

func (h *Handler) handleGetTicketSurveyRecord(w http.ResponseWriter, r *http.Request) {
	item, err := h.svc.GetTicketSurveyRecord(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "ref"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"item": item})
}

func (h *Handler) handleListSurveys(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListSurveys(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) handleListSurveyRecords(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.ListSurveyRecords(r.Context(), principalFrom(r.Context()))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Service) ArchiveSurveyRecord(ctx context.Context, p Principal, id string) error {
	if err := s.require(ctx, p, PermReviewTicket, ""); err != nil {
		return err
	}
	if !looksLikeUUID(id) {
		return badRequest("invalid_survey_id", "invalid survey id")
	}
	return s.store.ArchiveSurveyRecord(ctx, id)
}

func (s *Store) ArchiveSurveyRecord(ctx context.Context, id string) error {
	tag, err := s.q.Exec(ctx, `UPDATE tk.survey_followups
		SET archived_at = COALESCE(archived_at, now()), updated_at = now()
		WHERE id = $1::uuid AND status = 'sent'`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("survey_not_found", "survey not found")
	}
	return nil
}

func (h *Handler) handleArchiveSurveyRecord(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.ArchiveSurveyRecord(r.Context(), principalFrom(r.Context()), chi.URLParam(r, "id")); err != nil {
		writeAPIError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "archived"})
}

func (s *surveyFollowupService) responseStatus(ctx context.Context, followupID pgtype.UUID) (string, *time.Time, error) {
	var completedAt time.Time
	err := s.pool.QueryRow(ctx, `SELECT submitted_at FROM tk.survey_responses WHERE followup_id=$1 ORDER BY submitted_at ASC LIMIT 1`, followupID).Scan(&completedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return "pending", nil, nil
	}
	if err != nil {
		return "", nil, err
	}
	return "completed", &completedAt, nil
}
