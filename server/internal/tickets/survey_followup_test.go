package tickets

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/internal/dingtalklogin"
	dingtalk "github.com/multica-ai/multica/server/internal/integrations/dingtalk"
)

func TestSurveyRetrySchedule(t *testing.T) {
	tests := []struct {
		attempt int
		want    time.Duration
	}{
		{1, time.Minute},
		{2, 5 * time.Minute},
		{3, 30 * time.Minute},
		{4, 2 * time.Hour},
		{8, 2 * time.Hour},
	}
	for _, tt := range tests {
		if got := surveyRetryDelay(tt.attempt); got != tt.want {
			t.Fatalf("attempt %d delay = %s, want %s", tt.attempt, got, tt.want)
		}
	}
}

func TestSurveyTokenIsHashedAndUnpredictable(t *testing.T) {
	a, err := randomSurveyToken()
	if err != nil {
		t.Fatal(err)
	}
	b, err := randomSurveyToken()
	if err != nil {
		t.Fatal(err)
	}
	if a == b || surveyTokenHash(a) == a || surveyTokenHash(a) == surveyTokenHash(b) {
		t.Fatal("survey token generation or hashing is not safe")
	}
}

type surveyDingTalkMock struct {
	tokenCalls int32
	sendCalls  int32
	failAuth   bool
	failBiz    bool
	body       map[string]any
}

func newSurveyDingTalkMock(t *testing.T) (*surveyDingTalkMock, *httptest.Server) {
	t.Helper()
	mock := &surveyDingTalkMock{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1.0/oauth2/accessToken":
			atomic.AddInt32(&mock.tokenCalls, 1)
			_, _ = io.WriteString(w, `{"accessToken":"app-token","expireIn":7200}`)
		case "/topapi/v2/user/list":
			_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":{"has_more":false,"next_cursor":0,"list":[{"userid":"staff-1","email":"submitter@example.com","unionid":"union-1"}]}}`)
		case "/v1.0/robot/oToMessages/batchSend":
			count := atomic.AddInt32(&mock.sendCalls, 1)
			if mock.failAuth && count == 1 {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = io.WriteString(w, `{"code":"unauthorized","message":"expired"}`)
				return
			}
			if mock.failBiz {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = io.WriteString(w, `{"code":"permission_denied","message":"missing robot permission"}`)
				return
			}
			mock.body = map[string]any{}
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &mock.body)
			_, _ = io.WriteString(w, `{"processQueryKey":"query-1"}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(server.Close)
	return mock, server
}

func newSurveyDingTalkTestSender(server *httptest.Server) *surveyDingTalkSender {
	httpClient := server.Client()
	cfg := dingtalklogin.Config{ClientID: "app-id", ClientSecret: "app-secret", CorpID: "corp-id", APIBase: server.URL, OAPIBase: server.URL}
	return &surveyDingTalkSender{
		config:      cfg,
		loginClient: dingtalklogin.NewClient(httpClient),
		apiClient:   dingtalk.NewClient(httpClient, server.URL),
		now:         time.Now,
	}
}

func TestSurveyDingTalkSenderTokenRecipientPayloadAndSuccess(t *testing.T) {
	mock, server := newSurveyDingTalkMock(t)
	sender := newSurveyDingTalkTestSender(server)
	userID, err := sender.resolveByEmail(context.Background(), " Submitter@Example.com ")
	if err != nil || userID != "staff-1" {
		t.Fatalf("resolveByEmail = %q, %v", userID, err)
	}
	if err := sender.send(context.Background(), userID, "工单已上线\n填写问卷：/api/tickets/v1/surveys/token"); err != nil {
		t.Fatal(err)
	}
	if atomic.LoadInt32(&mock.tokenCalls) != 1 {
		t.Fatalf("token calls = %d, want 1", mock.tokenCalls)
	}
	if mock.body["robotCode"] != "app-id" || mock.body["msgKey"] != "sampleMarkdown" {
		t.Fatalf("payload = %#v", mock.body)
	}
	if ids, ok := mock.body["userIds"].([]any); !ok || len(ids) != 1 || ids[0] != "staff-1" {
		t.Fatalf("userIds = %#v", mock.body["userIds"])
	}
	param, ok := mock.body["msgParam"].(string)
	if !ok || !strings.Contains(param, "填写问卷") {
		t.Fatalf("msgParam = %#v", mock.body["msgParam"])
	}
}

func TestSurveyDingTalkSenderRetriesAuthenticationFailure(t *testing.T) {
	mock, server := newSurveyDingTalkMock(t)
	mock.failAuth = true
	sender := newSurveyDingTalkTestSender(server)
	if err := sender.send(context.Background(), "staff-1", "survey"); err != nil {
		t.Fatal(err)
	}
	if got := atomic.LoadInt32(&mock.sendCalls); got != 2 {
		t.Fatalf("send calls = %d, want token refresh retry", got)
	}
	if got := atomic.LoadInt32(&mock.tokenCalls); got != 2 {
		t.Fatalf("token calls = %d, want refresh", got)
	}
}

func TestSurveyDingTalkSenderBusinessFailureAndNotConfigured(t *testing.T) {
	mock, server := newSurveyDingTalkMock(t)
	mock.failBiz = true
	sender := newSurveyDingTalkTestSender(server)
	if err := sender.send(context.Background(), "staff-1", "survey"); err == nil || !strings.Contains(err.Error(), "permission_denied") {
		t.Fatalf("business failure = %v", err)
	}
	missing := &surveyDingTalkSender{}
	if err := missing.send(context.Background(), "staff-1", "survey"); !errors.Is(err, errSurveyDingTalkNotConfigured) {
		t.Fatalf("missing config error = %v", err)
	}
}

func TestSurveyDingTalkSenderNoMappingAndNoCurrentUserFallback(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1.0/oauth2/accessToken" {
			_, _ = io.WriteString(w, `{"accessToken":"app-token","expireIn":7200}`)
			return
		}
		if r.URL.Path == "/topapi/v2/user/list" {
			_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":{"has_more":false,"list":[]}}`)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()
	sender := newSurveyDingTalkTestSender(server)
	_, err := sender.resolveByEmail(context.Background(), "missing@example.com")
	if !errors.Is(err, errSurveyDingTalkRecipient) {
		t.Fatalf("missing mapping error = %v", err)
	}
}
