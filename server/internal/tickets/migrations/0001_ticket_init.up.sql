CREATE SCHEMA IF NOT EXISTS tk;

CREATE SEQUENCE IF NOT EXISTS tk.ticket_number_seq START WITH 101;

-- Ticket-owned departments (independent from Multica workspace membership).
CREATE TABLE tk.ticket_department (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    parent_id UUID,
    manager_member_id UUID,
    sort_order INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (parent_id IS NULL OR parent_id <> id),
    CHECK (manager_member_id IS NULL OR manager_member_id <> id)
);

-- Ticket member is a 1:1 extension row over public."user"; identity/display
-- fields are resolved from the core user table.
CREATE TABLE tk.ticket_member (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','admin','product','developer','business_lead','business','viewer')),
    department_id UUID,
    manager_member_id UUID,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
    last_active_at TIMESTAMPTZ,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (manager_member_id IS NULL OR manager_member_id <> id)
);

CREATE TABLE tk.ticket_member_project (
    member_id UUID NOT NULL,
    project_id UUID NOT NULL,
    created_by_member_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (member_id, project_id)
);

CREATE TABLE tk.ticket_role_permission (
    role TEXT NOT NULL CHECK (role IN ('owner','admin','product','developer','business_lead','business','viewer')),
    permission TEXT NOT NULL CHECK (permission IN (
        'view_all_tickets','submit_ticket','review_ticket','split_requirement','link_issue',
        'manage_plan','manage_version','manage_members','manage_permissions','view_audit'
    )),
    enabled BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (role, permission)
);

CREATE TABLE tk.ticket_project_role_permission (
    project_id UUID NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','admin','product','developer','business_lead','business','viewer')),
    permission TEXT NOT NULL CHECK (permission IN (
        'view_all_tickets','submit_ticket','review_ticket','split_requirement','link_issue',
        'manage_plan','manage_version','manage_members','manage_permissions','view_audit'
    )),
    enabled BOOLEAN NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, role, permission)
);

CREATE TABLE tk.ticket_project (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    key TEXT NOT NULL CHECK (key ~ '^[A-Z0-9]+$'),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
    owner_member_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    workspace_slug TEXT NOT NULL CHECK (btrim(workspace_slug) <> ''),
    workspace_name TEXT NOT NULL DEFAULT '',
    external_project_id UUID,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tk.ticket (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    ticket_number TEXT NOT NULL CHECK (btrim(ticket_number) <> ''),
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    description TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL CHECK (type IN ('feature','bug','improvement','tech_debt','research','task')),
    priority TEXT NOT NULL CHECK (priority IN ('p0','p1','p2','p3')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','scheduled','in_progress','launched','deferred')),
    source TEXT NOT NULL DEFAULT 'product' CHECK (source IN ('business','product','developer','customer','system')),
    business_impact TEXT NOT NULL DEFAULT '',
    expected_outcome TEXT NOT NULL DEFAULT '',
    is_core BOOLEAN NOT NULL DEFAULT false,
    acceptance_feedback TEXT NOT NULL DEFAULT '',
    actual_launched_at DATE,
    assignee_type TEXT NOT NULL DEFAULT 'none' CHECK (assignee_type IN ('member','agent','squad','none')),
    assignee_member_id UUID,
    assignee_external_workspace_slug TEXT,
    assignee_external_id UUID,
    assignee_name TEXT NOT NULL DEFAULT '',
    reporter_member_id UUID,
    reporter_name TEXT NOT NULL DEFAULT '',
    reporter_email TEXT,
    due_date DATE,
    estimated_points INTEGER NOT NULL DEFAULT 0 CHECK (estimated_points >= 0),
    related_ticket_id UUID,
    created_by_member_id UUID NOT NULL,
    updated_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (status <> 'launched' OR actual_launched_at IS NOT NULL),
    CHECK (status <> 'deferred' OR btrim(acceptance_feedback) <> ''),
    CHECK (related_ticket_id IS NULL OR related_ticket_id <> id)
);

CREATE TABLE tk.ticket_task (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    ticket_project_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    workspace_slug TEXT NOT NULL CHECK (btrim(workspace_slug) <> ''),
    workspace_name TEXT NOT NULL DEFAULT '',
    issue_id UUID NOT NULL,
    issue_identifier TEXT NOT NULL DEFAULT '',
    project_id UUID,
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    description TEXT,
    status TEXT NOT NULL DEFAULT 'backlog' CHECK (status ~ '^[a-z0-9][a-z0-9_]{0,31}$'),
    status_category TEXT CHECK (status_category IN ('unstarted','started','done','closed')),
    status_name TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'none' CHECK (priority IN ('urgent','high','medium','low','none')),
    assignee_type TEXT CHECK (assignee_type IN ('member','agent','squad')),
    assignee_id UUID,
    assignee_name TEXT NOT NULL DEFAULT '',
    due_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    run_status TEXT CHECK (run_status IN ('queued','running','succeeded','failed')),
    pull_request_number INTEGER,
    pull_request_state TEXT CHECK (pull_request_state IN ('open','merged','closed')),
    ci_status TEXT CHECK (ci_status IN ('pending','success','failure')),
    sync_status TEXT NOT NULL DEFAULT 'synced' CHECK (sync_status IN ('synced','pending','failed')),
    last_synced_at TIMESTAMPTZ,
    linked_by_member_id UUID NOT NULL,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tk.ticket_message (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    parent_id UUID,
    author_type TEXT NOT NULL DEFAULT 'member' CHECK (author_type IN ('customer','member')),
    author_member_id UUID,
    author_name TEXT NOT NULL DEFAULT '',
    author_email TEXT,
    body TEXT NOT NULL CHECK (btrim(body) <> ''),
    pinned BOOLEAN NOT NULL DEFAULT false,
    resolved BOOLEAN NOT NULL DEFAULT false,
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE TABLE tk.ticket_message_reaction (
    message_id UUID NOT NULL,
    member_id UUID NOT NULL,
    emoji TEXT NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, emoji, member_id)
);

CREATE TABLE tk.ticket_activity (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL,
    actor_type TEXT NOT NULL DEFAULT 'member' CHECK (actor_type IN ('member','agent','system','customer')),
    actor_user_id UUID,
    actor_member_id UUID,
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL CHECK (btrim(action) <> ''),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tk.ticket_admin_audit (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    actor_user_id UUID,
    actor_member_id UUID,
    actor_name TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL CHECK (btrim(action) <> ''),
    target_type TEXT NOT NULL CHECK (target_type IN ('project','member','permission','plan','version','release')),
    target_id UUID,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tk.ticket_plan (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL,
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    plan_type TEXT NOT NULL CHECK (plan_type IN ('monthly','quarterly')),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    objective TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','active','completed','cancelled')),
    owner_member_id UUID NOT NULL,
    created_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (start_date <= end_date)
);

CREATE TABLE tk.ticket_plan_key_result (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    plan_id UUID NOT NULL,
    title TEXT NOT NULL CHECK (btrim(title) <> ''),
    target NUMERIC(14,2) NOT NULL DEFAULT 0,
    current NUMERIC(14,2) NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tk.ticket_plan_item (
    plan_id UUID NOT NULL,
    ticket_id UUID NOT NULL,
    commitment BOOLEAN NOT NULL DEFAULT false,
    priority_order INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    added_by_member_id UUID,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (plan_id, ticket_id)
);

CREATE TABLE tk.ticket_version (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL,
    version_number TEXT NOT NULL CHECK (btrim(version_number) <> ''),
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    start_date DATE NOT NULL,
    target_date DATE NOT NULL,
    released_at DATE,
    status TEXT NOT NULL DEFAULT 'planning' CHECK (status IN ('planning','active','ready','released','cancelled')),
    owner_member_id UUID NOT NULL,
    release_notes TEXT NOT NULL DEFAULT '',
    created_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (start_date <= target_date)
);

CREATE TABLE tk.ticket_version_ticket (
    version_id UUID NOT NULL,
    ticket_id UUID NOT NULL,
    added_by_member_id UUID,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (version_id, ticket_id)
);

CREATE TABLE tk.ticket_release (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL,
    version_id UUID NOT NULL,
    release_number TEXT NOT NULL CHECK (btrim(release_number) <> ''),
    environment TEXT NOT NULL CHECK (environment IN ('staging','production')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('draft','pending','deploying','succeeded','failed','rolled_back')),
    release_notes TEXT NOT NULL DEFAULT '',
    approved_by_member_id UUID,
    deployed_by_member_id UUID,
    deployed_at TIMESTAMPTZ,
    deployment_url TEXT NOT NULL DEFAULT '',
    result_summary TEXT NOT NULL DEFAULT '',
    created_by_member_id UUID NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tk.ticket_attachment (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    ticket_id UUID,
    message_id UUID,
    file_name TEXT NOT NULL CHECK (btrim(file_name) <> ''),
    content_type TEXT NOT NULL DEFAULT '',
    size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    storage_key TEXT NOT NULL DEFAULT '',
    external_attachment_id UUID,
    workspace_slug TEXT,
    url TEXT NOT NULL DEFAULT '',
    uploaded_by_member_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ticket_id IS NOT NULL OR message_id IS NOT NULL)
);

CREATE TABLE tk.ticket_idempotency (
    key TEXT NOT NULL CHECK (char_length(key) BETWEEN 1 AND 128),
    user_id UUID NOT NULL,
    endpoint TEXT NOT NULL,
    request_hash TEXT NOT NULL DEFAULT '',
    resource_type TEXT NOT NULL DEFAULT '',
    resource_id UUID,
    response_status INTEGER,
    response_body JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, key)
);
