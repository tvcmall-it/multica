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
		case "/topapi/v2/department/listsub":
			_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":[]}`)
		case "/topapi/v2/user/list":
			_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":{"has_more":false,"next_cursor":0,"list":[{"userid":"staff-1","email":"submitter@example.com","unionid":"union-1"}]}}`)
		case "/v1.0/card/ai/instances/createAndDeliver":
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
			_, _ = io.WriteString(w, `{"success":true,"result":{"deliverResults":[{"success":true,"errorMsg":""}],"outTrackId":"track-1"}}`)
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
		httpClient:  httpClient,
		robotCode:   "robot-code",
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
	card := testSurveyDingTalkCard()
	if err := sender.send(context.Background(), userID, card); err != nil {
		t.Fatal(err)
	}
	if atomic.LoadInt32(&mock.tokenCalls) != 1 {
		t.Fatalf("token calls = %d, want 1", mock.tokenCalls)
	}
	if mock.body["openSpaceId"] != "dtv1.card//IM_ROBOT.staff-1" || mock.body["flowStatus"] != "FINISH" {
		t.Fatalf("payload = %#v", mock.body)
	}
	deliverModel, ok := mock.body["imRobotOpenDeliverModel"].(map[string]any)
	if !ok || deliverModel["robotCode"] != "robot-code" || deliverModel["spaceType"] != "IM_ROBOT" {
		t.Fatalf("imRobotOpenDeliverModel = %#v", mock.body["imRobotOpenDeliverModel"])
	}
	messages, ok := mock.body["a2uiMessages"].([]any)
	if !ok || len(messages) != 3 {
		t.Fatalf("a2uiMessages = %#v", mock.body["a2uiMessages"])
	}
	joined := ""
	for _, message := range messages {
		if text, ok := message.(string); ok {
			joined += text
		}
	}
	if !strings.Contains(joined, "上线测试需求") || !strings.Contains(joined, "dingtalk://dingtalkclient/page/link") {
		t.Fatalf("a2uiMessages = %s", joined)
	}
}

func testSurveyDingTalkCard() surveyDingTalkCard {
	return surveyDingTalkCard{
		Title:        "TKT-1 上线回访问卷待填写",
		TicketNumber: "TKT-1",
		TicketTitle:  "上线测试需求",
		OwnerName:    "张三",
		LaunchedAt:   "2026-12-29",
		Deadline:     "2027-02-11",
		SurveyURL:    "https://example.com/tickets/surveys/token",
	}
}

func TestSurveyDingTalkSenderRetriesAuthenticationFailure(t *testing.T) {
	mock, server := newSurveyDingTalkMock(t)
	mock.failAuth = true
	sender := newSurveyDingTalkTestSender(server)
	if err := sender.send(context.Background(), "staff-1", testSurveyDingTalkCard()); err != nil {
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
	if err := sender.send(context.Background(), "staff-1", testSurveyDingTalkCard()); err == nil || !strings.Contains(err.Error(), "permission_denied") {
		t.Fatalf("business failure = %v", err)
	}
	missing := &surveyDingTalkSender{}
	if err := missing.send(context.Background(), "staff-1", testSurveyDingTalkCard()); !errors.Is(err, errSurveyDingTalkNotConfigured) {
		t.Fatalf("missing config error = %v", err)
	}
}

func TestSurveyDingTalkSenderNoMappingAndNoCurrentUserFallback(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1.0/oauth2/accessToken" {
			_, _ = io.WriteString(w, `{"accessToken":"app-token","expireIn":7200}`)
			return
		}
		if r.URL.Path == "/topapi/v2/department/listsub" {
			_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":[]}`)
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

func TestSurveyDingTalkSenderResolvesUserInSubDepartment(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1.0/oauth2/accessToken":
			_, _ = io.WriteString(w, `{"accessToken":"app-token","expireIn":7200}`)
		case "/topapi/v2/department/listsub":
			raw, _ := io.ReadAll(r.Body)
			if strings.Contains(string(raw), `"dept_id":1`) {
				_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":[{"dept_id":2}]}`)
			} else {
				_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":[]}`)
			}
		case "/topapi/v2/user/list":
			raw, _ := io.ReadAll(r.Body)
			if strings.Contains(string(raw), `"dept_id":2`) {
				_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":{"has_more":false,"list":[{"userid":"staff-2","email":"submitter@example.com"}]}}`)
			} else {
				_, _ = io.WriteString(w, `{"errcode":0,"errmsg":"ok","result":{"has_more":false,"list":[]}}`)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	sender := newSurveyDingTalkTestSender(server)
	userID, err := sender.resolveByEmail(context.Background(), "submitter@example.com")
	if err != nil || userID != "staff-2" {
		t.Fatalf("resolveByEmail = %q, %v", userID, err)
	}
}
