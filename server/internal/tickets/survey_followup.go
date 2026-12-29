package tickets

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/dingtalklogin"
	dingtalk "github.com/multica-ai/multica/server/internal/integrations/dingtalk"
	"github.com/multica-ai/multica/server/internal/util"
)

const (
	surveyLaunchedStatus   = "launched"
	surveyTemplateVersion  = "v1"
	surveyDueDelay         = 14 * 24 * time.Hour
	surveyTokenTTL         = 30 * 24 * time.Hour
	surveyPollInterval     = time.Minute
	surveyDeliveryInterval = 15 * time.Second
)

var (
	errSurveyDingTalkNotConfigured = errors.New("DingTalk survey OpenAPI is not configured")
	errSurveyDingTalkRecipient     = errors.New("DingTalk survey recipient could not be resolved")
)

type surveyDingTalkSender struct {
	config      dingtalklogin.Config
	loginClient *dingtalklogin.Client
	apiClient   *dingtalk.Client
	now         func() time.Time

	mu              sync.Mutex
	appAccessToken  string
	appTokenExpires time.Time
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
		apiClient:   dingtalk.NewClient(httpClient, cfg.APIBase),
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
	appToken, err := s.appToken(ctx)
	if err != nil {
		return "", err
	}
	users, err := s.loginClient.FindUsersByEmail(ctx, s.config, appToken, email)
	if err != nil {
		return "", fmt.Errorf("resolve DingTalk recipient by email: %w", err)
	}
	ids := make(map[string]struct{}, len(users))
	for _, user := range users {
		if id := strings.TrimSpace(user.UserID); id != "" {
			ids[id] = struct{}{}
			continue
		}
		if unionID := strings.TrimSpace(user.UnionID); unionID != "" {
			id, resolveErr := s.loginClient.GetUserIDByUnionID(ctx, s.config, appToken, unionID)
			if resolveErr != nil {
				return "", fmt.Errorf("resolve DingTalk unionid %q: %w", unionID, resolveErr)
			}
			if id = strings.TrimSpace(id); id != "" {
				ids[id] = struct{}{}
			}
		}
	}
	if len(ids) == 0 {
		return "", fmt.Errorf("%w: no exact DingTalk directory match for %q", errSurveyDingTalkRecipient, email)
	}
	if len(ids) > 1 {
		return "", fmt.Errorf("%w: email %q matched %d DingTalk users", errSurveyDingTalkRecipient, email, len(ids))
	}
	for id := range ids {
		return id, nil
	}
	return "", fmt.Errorf("%w: empty DingTalk userid", errSurveyDingTalkRecipient)
}

func (s *surveyDingTalkSender) send(ctx context.Context, userID, content string) error {
	if !s.configured() {
		return errSurveyDingTalkNotConfigured
	}
	if strings.TrimSpace(userID) == "" {
		return fmt.Errorf("%w: DingTalk userid is empty", errSurveyDingTalkRecipient)
	}
	if s.apiClient == nil {
		return errors.New("DingTalk OpenAPI client is unavailable")
	}
	_, err := s.apiClient.SendMarkdownToUser(ctx, s.config.ClientID, s.config.ClientID, s.config.ClientSecret, userID, "上线回访问卷", content)
	return err
}

type surveyFollowupService struct {
	pool     *pgxpool.Pool
	now      func() time.Time
	dingtalk *surveyDingTalkSender
	once     sync.Once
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
	dingTalkContent := "工单已上线（" + util.UUIDToString(f.TicketID) + "）\n填写问卷：/api/tickets/v1/surveys/" + token
	dingTalkUserID, resolveErr := s.resolveDingTalkRecipient(ctx, f)
	var dingTalkErr error
	if resolveErr != nil {
		dingTalkErr = resolveErr
	} else {
		// The DingTalk client refreshes an expired app token once. A second
		// immediate attempt covers transient transport failures while keeping the
		// inbox delivery as the primary, independently audited channel.
		for attempt := 0; attempt < 2; attempt++ {
			dingTalkErr = s.dingtalk.send(ctx, dingTalkUserID, dingTalkContent)
			if dingTalkErr == nil {
				break
			}
			if attempt == 0 {
				time.Sleep(100 * time.Millisecond)
			}
		}
	}
	errorMessage := ""
	switch {
	case errors.Is(dingTalkErr, errSurveyDingTalkNotConfigured), errors.Is(dingTalkErr, errSurveyDingTalkRecipient):
		_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'dingtalk',$2,'skipped',$3)`, f.ID, f.Attempts, dingTalkErr.Error())
	case dingTalkErr != nil:
		errorMessage = "dingtalk: " + dingTalkErr.Error()
		_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'dingtalk',$2,'failed',$3)`, f.ID, f.Attempts, dingTalkErr.Error())
		slog.Warn("survey DingTalk delivery failed after inbox delivery", "followup_id", util.UUIDToString(f.ID), "error", dingTalkErr)
	default:
		_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'dingtalk',$2,'sent','')`, f.ID, f.Attempts)
	}
	_, _ = s.pool.Exec(ctx, `UPDATE tk.survey_followups SET status='sent',sent_at=now(),error_message=$2,updated_at=now() WHERE id=$1 AND status='sending'`, f.ID, errorMessage)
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
	err = tx.QueryRow(r.Context(), `SELECT submitted_at FROM tk.survey_responses WHERE followup_id=$1 ORDER BY submitted_at ASC LIMIT 1`, f.ID).Scan(&completedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		if _, err = tx.Exec(r.Context(), `INSERT INTO tk.survey_responses(followup_id,answers,respondent_ip) VALUES($1,$2::jsonb,$3)`, f.ID, raw, r.RemoteAddr); err != nil {
			http.Error(w, "save response failed", http.StatusInternalServerError)
			return
		}
		completedAt = h.svc.survey.now().UTC()
	} else if err != nil {
		http.Error(w, "save response failed", http.StatusInternalServerError)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		http.Error(w, "save response failed", http.StatusInternalServerError)
		return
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
