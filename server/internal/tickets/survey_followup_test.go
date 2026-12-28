package tickets

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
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

func TestSurveyDingTalkSenderPayloadAndSuccess(t *testing.T) {
	var got map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("request = %s %s content-type=%q", r.Method, r.URL, r.Header.Get("Content-Type"))
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"errcode":0,"errmsg":"ok"}`))
	}))
	defer server.Close()

	sender := &surveyDingTalkSender{webhook: server.URL, client: server.Client(), now: func() time.Time { return time.Unix(1700000000, 0) }}
	if err := sender.send(t.Context(), "survey content"); err != nil {
		t.Fatal(err)
	}
	if got["msgtype"] != "text" || got["text"].(map[string]any)["content"] != "survey content" {
		t.Fatalf("payload = %#v", got)
	}
}

func TestSurveyDingTalkSenderSignature(t *testing.T) {
	secret := "test-secret"
	timestamp := time.Unix(1700000000, 0)
	var gotTimestamp string
	var gotSign string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotTimestamp = r.URL.Query().Get("timestamp")
		gotSign = r.URL.Query().Get("sign")
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	sender := &surveyDingTalkSender{webhook: server.URL, secret: secret, client: server.Client(), now: func() time.Time { return timestamp }}
	if err := sender.send(t.Context(), "signed"); err != nil {
		t.Fatal(err)
	}
	wantTimestamp := strconv.FormatInt(timestamp.UnixMilli(), 10)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(wantTimestamp + "\n" + secret))
	wantSign := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if gotTimestamp != wantTimestamp || gotSign != wantSign {
		t.Fatalf("signature timestamp=%q sign=%q, want timestamp=%q sign=%q", gotTimestamp, gotSign, wantTimestamp, wantSign)
	}
}

func TestSurveyDingTalkSenderFailureAndUnconfigured(t *testing.T) {
	failure := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte("upstream failed"))
	}))
	defer failure.Close()
	sender := &surveyDingTalkSender{webhook: failure.URL, client: failure.Client(), now: time.Now}
	if err := sender.send(t.Context(), "failure"); err == nil || !strings.Contains(err.Error(), "502") {
		t.Fatalf("failure error = %v", err)
	}
	missing := &surveyDingTalkSender{}
	if err := missing.send(t.Context(), "missing"); !errors.Is(err, errSurveyDingTalkNotConfigured) {
		t.Fatalf("missing error = %v", err)
	}
	oldWebhook, oldSecret := os.Getenv("MULTICA_TICKET_SURVEY_DINGTALK_WEBHOOK"), os.Getenv("MULTICA_TICKET_SURVEY_DINGTALK_SECRET")
	defer func() {
		_ = os.Setenv("MULTICA_TICKET_SURVEY_DINGTALK_WEBHOOK", oldWebhook)
		_ = os.Setenv("MULTICA_TICKET_SURVEY_DINGTALK_SECRET", oldSecret)
	}()
	_ = os.Unsetenv("MULTICA_TICKET_SURVEY_DINGTALK_WEBHOOK")
	_ = os.Unsetenv("MULTICA_TICKET_SURVEY_DINGTALK_SECRET")
	if got := newSurveyDingTalkSender(time.Now).send(t.Context(), "missing"); !errors.Is(got, errSurveyDingTalkNotConfigured) {
		t.Fatalf("env missing error = %v", got)
	}
}
