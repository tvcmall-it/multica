package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/analytics"
	"github.com/multica-ai/multica/server/internal/auth"
	"github.com/multica-ai/multica/server/internal/dingtalklogin"
	"github.com/multica-ai/multica/server/internal/logger"
	obsmetrics "github.com/multica-ai/multica/server/internal/metrics"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

const (
	dingTalkLoginCodeNotConfigured  = "dingtalk_login_not_configured"
	dingTalkLoginCodeInvalidOAuth   = "oauth_code_invalid"
	dingTalkLoginCodeAccountNoEmail = "dingtalk_account_no_email"
	dingTalkLoginCodeCorpNotAllowed = "dingtalk_corp_not_allowed"
)

type DingTalkLoginRequest struct {
	Code        string `json:"code"`
	RedirectURI string `json:"redirect_uri"`
}

type DingTalkLoginConfigResponse struct {
	Enabled      bool     `json:"enabled"`
	ClientID     string   `json:"client_id,omitempty"`
	RedirectURI  string   `json:"redirect_uri,omitempty"`
	RedirectURIs []string `json:"redirect_uris,omitempty"`
}

// GetDingTalkLoginConfig exposes only the public parts of the DingTalk login
// configuration so the web login page can decide whether to show the button.
// Keeping this on its own route avoids changing the shared AppConfig schema.
func (h *Handler) GetDingTalkLoginConfig(w http.ResponseWriter, r *http.Request) {
	cfg := dingtalklogin.ConfigFromEnv()
	resp := DingTalkLoginConfigResponse{Enabled: cfg.Enabled()}
	if resp.Enabled {
		resp.ClientID = cfg.ClientID
		resp.RedirectURIs = cfg.RedirectURIs
		resp.RedirectURI = pickDingTalkRedirectURI(r, cfg.RedirectURIs, cfg.RedirectURI)
	}
	writeJSON(w, http.StatusOK, resp)
}

// pickDingTalkRedirectURI prefers the configured callback whose origin
// matches the browser that requested the config, so old web bundles that
// only read redirect_uri behave correctly on both localhost and LAN origins.
func pickDingTalkRedirectURI(r *http.Request, redirectURIs []string, fallback string) string {
	if len(redirectURIs) == 0 {
		return fallback
	}
	requestOrigin := ""
	for _, raw := range []string{r.Header.Get("Origin"), r.Header.Get("Referer")} {
		if raw == "" {
			continue
		}
		if u, err := url.Parse(raw); err == nil && u.Scheme != "" && u.Host != "" {
			requestOrigin = u.Scheme + "://" + u.Host
			break
		}
	}
	if requestOrigin != "" {
		for _, candidate := range redirectURIs {
			if u, err := url.Parse(candidate); err == nil && u.Scheme != "" &&
				u.Scheme+"://"+u.Host == requestOrigin {
				return candidate
			}
		}
	}
	return fallback
}

// DingTalkLogin exchanges a DingTalk OAuth2 authorization code for a Multica
// session. It deliberately lives in the handler package so it can reuse the
// existing email/signup policy, JWT session issuance, and cookie helpers
// without modifying the email-code or Google login implementations.
func (h *Handler) DingTalkLogin(w http.ResponseWriter, r *http.Request) {
	var req DingTalkLoginRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Code = strings.TrimSpace(req.Code)
	if req.Code == "" {
		writeError(w, http.StatusBadRequest, "code is required")
		return
	}

	cfg := dingtalklogin.ConfigFromEnv()
	if !cfg.Enabled() {
		writeFeatureDisabled(w, dingTalkLoginCodeNotConfigured, "DingTalk login is not configured")
		return
	}

	client := dingtalklogin.NewClient(nil)
	token, err := client.ExchangeCode(r.Context(), cfg, req.Code)
	if err != nil {
		if errors.Is(err, dingtalklogin.ErrInvalidCode) {
			writeErrorCode(w, http.StatusBadRequest, dingTalkLoginCodeInvalidOAuth, "failed to exchange code with DingTalk")
			return
		}
		slog.Error("dingtalk login token exchange failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusBadGateway, "failed to exchange code with DingTalk")
		return
	}

	info, err := client.GetUserInfo(r.Context(), cfg, token.AccessToken)
	if err != nil {
		slog.Error("dingtalk login userinfo fetch failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusBadGateway, "failed to fetch user info from DingTalk")
		return
	}

	if !dingTalkCorpAllowed(cfg.CorpID, token.CorpID, info.CorpID) {
		writeErrorCode(w, http.StatusForbidden, dingTalkLoginCodeCorpNotAllowed, "this DingTalk organization is not allowed on this instance")
		return
	}

	email := strings.ToLower(strings.TrimSpace(info.Email))
	if email == "" && strings.TrimSpace(info.UnionID) != "" {
		// /v1.0/contact/users/me only returns a personal mailbox the user set
		// in DingTalk (never the @dingtalk.com address). Fall back to the
		// enterprise directory lookup: fieldEmail (邮箱等个人信息) plus
		// qyapi_get_member expose result.org_email / result.email through
		// topapi/v2/user/get.
		directoryEmail, err := dingTalkDirectoryEmail(r.Context(), client, cfg, info.UnionID)
		if err != nil {
			// Missing directory permission must not block other users whose
			// personal profile already carries an email; log the actionable
			// provider error (e.g. requiredScopes=[qyapi_get_member]) and
			// surface the no-email error below.
			slog.Warn("dingtalk login directory email fallback failed", append(logger.RequestAttrs(r), "error", err)...)
		} else {
			email = strings.ToLower(strings.TrimSpace(directoryEmail))
		}
	}
	if email == "" {
		writeErrorCode(w, http.StatusBadRequest, dingTalkLoginCodeAccountNoEmail, "DingTalk did not provide an email address for this sign-in")
		return
	}

	// Reuse the existing email-code and Google login path for account
	// lookup/creation, signup allowlists, pending invitations and disabled
	// accounts. This also allows DingTalk login to create new accounts under
	// the instance's normal ALLOW_SIGNUP policy.
	user, isNew, err := h.findOrCreateUser(r.Context(), email)
	if err != nil {
		if writeGoogleLoginActionableError(w, err) {
			return
		}
		slog.Warn("dingtalk login user lookup or creation failed", append(logger.RequestAttrs(r), "error", err, "email", email)...)
		writeError(w, http.StatusInternalServerError, "failed to create user")
		return
	}
	if isNew {
		evt := analytics.Signup(uuidToString(user.ID), user.Email, signupSourceFromRequest(r))
		evt.Properties["auth_method"] = "dingtalk"
		obsmetrics.RecordEvent(h.Analytics, h.Metrics, evt)
	}
	ticketRole := h.ensureDingTalkTicketMember(r.Context(), uuidToString(user.ID), email)

	// Match the Google profile backfill behavior: fill a default name or a
	// missing avatar, but never overwrite a user's customized profile.
	needsUpdate := false
	newName := user.Name
	newAvatar := user.AvatarUrl
	if nick := strings.TrimSpace(info.Nick); nick != "" && user.Name == strings.Split(email, "@")[0] {
		newName = nick
		needsUpdate = true
	}
	if avatar := strings.TrimSpace(info.AvatarURL); avatar != "" && !user.AvatarUrl.Valid {
		newAvatar = pgtype.Text{String: avatar, Valid: true}
		needsUpdate = true
	}
	if needsUpdate {
		updated, err := h.Queries.UpdateUser(r.Context(), db.UpdateUserParams{
			ID:        user.ID,
			Name:      newName,
			AvatarUrl: newAvatar,
		})
		if err == nil {
			user = updated
		}
	}

	tokenString, err := h.issueJWT(user, auth.SessionClientLogin)
	if err != nil {
		if writeGoogleLoginActionableError(w, err) {
			return
		}
		slog.Warn("dingtalk login failed", append(logger.RequestAttrs(r), "error", err, "email", email)...)
		writeError(w, http.StatusInternalServerError, "failed to generate token")
		return
	}

	if err := auth.SetAuthCookies(w, tokenString); err != nil {
		slog.Warn("dingtalk login failed to set auth cookies", "error", err)
	}
	if h.CFSigner != nil {
		for _, cookie := range h.CFSigner.SignedCookies(time.Now().Add(auth.AuthTokenTTL())) {
			http.SetCookie(w, cookie)
		}
	}

	slog.Info("user logged in via dingtalk", append(logger.RequestAttrs(r), "user_id", uuidToString(user.ID), "email", user.Email)...)
	writeJSON(w, http.StatusOK, LoginResponse{
		Token:      tokenString,
		User:       h.userToResponse(user),
		IsNewUser:  isNew,
		TicketRole: ticketRole,
	})
}

// ensureDingTalkTicketMember gives a DingTalk sign-in account a default
// business ticket membership: ordinary employees can submit tickets and only
// see their own submissions. Ticket membership is a separate table from
// Multica workspace membership, so without this row a newly created DingTalk
// user cannot enter the ticket module. Existing members (including owners and
// admins) are left untouched by ON CONFLICT DO NOTHING, and login never fails
// when the ticket schema has not been migrated yet.
func (h *Handler) ensureDingTalkTicketMember(ctx context.Context, userID, email string) string {
	if h.DB == nil || strings.TrimSpace(userID) == "" {
		return ""
	}
	if _, err := h.DB.Exec(ctx, `INSERT INTO tk.ticket_member (user_id, role, status)
		VALUES ($1::uuid, 'business', 'active')
		ON CONFLICT (user_id) DO NOTHING`, userID); err != nil {
		slog.Warn("dingtalk login: ensure ticket member failed", "email", email, "error", err)
		return ""
	}
	var role string
	if err := h.DB.QueryRow(ctx, `SELECT role FROM tk.ticket_member WHERE user_id = $1::uuid`, userID).Scan(&role); err != nil {
		slog.Warn("dingtalk login: read ticket member role failed", "email", email, "error", err)
		return ""
	}
	return role
}

// dingTalkDirectoryEmail resolves the enterprise email address from the
// OAuth unionId using the app access token. It prefers org_email (corporate
// mailbox) and falls back to email (employee email field).
func dingTalkDirectoryEmail(ctx context.Context, client *dingtalklogin.Client, cfg dingtalklogin.Config, unionID string) (string, error) {
	appToken, err := client.FetchAppAccessToken(ctx, cfg)
	if err != nil {
		return "", err
	}
	userID, err := client.GetUserIDByUnionID(ctx, cfg, appToken.AccessToken, unionID)
	if err != nil {
		return "", err
	}
	detail, err := client.GetUserDetail(ctx, cfg, appToken.AccessToken, userID)
	if err != nil {
		return "", err
	}
	if orgEmail := strings.TrimSpace(detail.OrgEmail); orgEmail != "" {
		return orgEmail, nil
	}
	return detail.Email, nil
}

func dingTalkCorpAllowed(expected, tokenCorpID, userCorpID string) bool {
	expected = strings.TrimSpace(expected)
	if expected == "" {
		return false
	}
	tokenCorp := strings.TrimSpace(tokenCorpID)
	userCorp := strings.TrimSpace(userCorpID)
	if tokenCorp != "" && tokenCorp != expected {
		return false
	}
	if userCorp != "" && userCorp != expected {
		return false
	}
	return tokenCorp == expected || userCorp == expected
}
