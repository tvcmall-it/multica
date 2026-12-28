package tickets

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/multica-ai/multica/server/internal/inbox"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
)

const (
	surveyLaunchedStatus   = "launched"
	surveyTemplateVersion  = "v1"
	surveyDueDelay         = 14 * 24 * time.Hour
	surveyTokenTTL         = 30 * 24 * time.Hour
	surveyPollInterval     = time.Minute
	surveyDeliveryInterval = 15 * time.Second
)

var errSurveyDingTalkNotConfigured = errors.New("DingTalk survey robot is not configured")

type surveyDingTalkSender struct {
	webhook string
	secret  string
	client  *http.Client
	now     func() time.Time
}

func newSurveyDingTalkSender(now func() time.Time) *surveyDingTalkSender {
	if now == nil {
		now = time.Now
	}
	return &surveyDingTalkSender{
		webhook: strings.TrimSpace(os.Getenv("MULTICA_TICKET_SURVEY_DINGTALK_WEBHOOK")),
		secret:  os.Getenv("MULTICA_TICKET_SURVEY_DINGTALK_SECRET"),
		client:  &http.Client{Timeout: 15 * time.Second},
		now:     now,
	}
}

func (s *surveyDingTalkSender) send(ctx context.Context, content string) error {
	if s == nil || s.webhook == "" {
		return errSurveyDingTalkNotConfigured
	}
	u, err := url.Parse(s.webhook)
	if err != nil {
		return fmt.Errorf("parse DingTalk webhook: %w", err)
	}
	if s.secret != "" {
		timestamp := strconv.FormatInt(s.now().UnixMilli(), 10)
		mac := hmac.New(sha256.New, []byte(s.secret))
		_, _ = mac.Write([]byte(timestamp + "\n" + s.secret))
		query := u.Query()
		query.Set("timestamp", timestamp)
		query.Set("sign", base64.StdEncoding.EncodeToString(mac.Sum(nil)))
		u.RawQuery = query.Encode()
	}
	payload, err := json.Marshal(map[string]any{
		"msgtype": "text",
		"text":    map[string]string{"content": content},
	})
	if err != nil {
		return fmt.Errorf("encode DingTalk payload: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u.String(), bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("create DingTalk request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	client := s.client
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("send DingTalk webhook: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return fmt.Errorf("DingTalk webhook returned %s: %s", resp.Status, strings.TrimSpace(string(body)))
	}
	var result struct {
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	if len(bytes.TrimSpace(body)) > 0 && json.Unmarshal(body, &result) == nil && result.ErrCode != 0 {
		return fmt.Errorf("DingTalk webhook error %d: %s", result.ErrCode, result.ErrMsg)
	}
	return nil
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
	err = s.sendInbox(ctx, f, "/api/tickets/v1/surveys/"+token)
	if err != nil {
		_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'inbox',$2,'failed',$3)`, f.ID, f.Attempts, err.Error())
		_, _ = s.pool.Exec(ctx, `UPDATE tk.survey_followups SET status='failed',error_message=$2,next_attempt_at=$3,updated_at=now() WHERE id=$1 AND status='sending'`, f.ID, err.Error(), s.now().UTC().Add(surveyRetryDelay(f.Attempts)))
		return
	}
	_, _ = s.pool.Exec(ctx, `INSERT INTO tk.survey_send_audit(followup_id,channel,attempt,status,error_message) VALUES($1,'inbox',$2,'sent','')`, f.ID, f.Attempts)
	dingTalkContent := "上线回访问卷\n工单已上线（" + util.UUIDToString(f.TicketID) + "）\n填写问卷：/api/tickets/v1/surveys/" + token
	dingTalkErr := s.dingtalk.send(ctx, dingTalkContent)
	errorMessage := ""
	switch {
	case errors.Is(dingTalkErr, errSurveyDingTalkNotConfigured):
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
	if _, err := tx.Exec(ctx, `UPDATE tk.survey_followups SET status='sending',attempts=$2,token_hash=$3,updated_at=now() WHERE id=$1`, f.ID, f.Attempts, hash); err != nil {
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

func (s *surveyFollowupService) sendInbox(ctx context.Context, f surveyFollowup, surveyURL string) error {
	var userID, workspaceID string
	err := s.pool.QueryRow(ctx, `SELECT tm.user_id::text,COALESCE((SELECT tt.workspace_id::text FROM tk.ticket_task tt WHERE tt.ticket_id=$1 ORDER BY tt.created_at ASC LIMIT 1),'') FROM tk.ticket_member tm WHERE tm.id=$2`, f.TicketID, f.ReporterMemberID).Scan(&userID, &workspaceID)
	if err != nil {
		return fmt.Errorf("resolve reporter inbox recipient: %w", err)
	}
	if workspaceID == "" {
		return errors.New("ticket has no linked workspace for inbox delivery")
	}
	recipient, err := util.ParseUUID(userID)
	if err != nil {
		return fmt.Errorf("invalid reporter user id: %w", err)
	}
	workspace, err := util.ParseUUID(workspaceID)
	if err != nil {
		return fmt.Errorf("invalid ticket workspace id: %w", err)
	}
	details, _ := json.Marshal(map[string]any{"followup_id": util.UUIDToString(f.ID), "ticket_id": util.UUIDToString(f.TicketID), "survey_url": surveyURL})
	_, _, err = inbox.Deliver(ctx, db.New(s.pool), nil, inbox.Notification{Params: db.CreateInboxItemParams{
		ID: dbid.NewV7(), WorkspaceID: workspace, RecipientType: "member", RecipientID: recipient,
		Type: "issue_subscribed", Severity: "info", Title: "上线回访问卷",
		Body: pgtype.Text{String: "工单已上线，填写 14 天回访问卷：" + surveyURL, Valid: true}, Details: details,
	}})
	return err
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
	writeJSON(w, http.StatusOK, map[string]any{"followup_id": util.UUIDToString(f.ID), "ticket_id": util.UUIDToString(f.TicketID), "template_version": surveyTemplateVersion, "expires_at": f.TokenExpiresAt})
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
	raw, _ := json.Marshal(answers)
	_, err := h.svc.pool.Exec(r.Context(), `INSERT INTO tk.survey_responses(followup_id,answers,respondent_ip) VALUES($1,$2::jsonb,$3)`, f.ID, raw, r.RemoteAddr)
	if err != nil {
		http.Error(w, "save response failed", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"status": "received"})
}
